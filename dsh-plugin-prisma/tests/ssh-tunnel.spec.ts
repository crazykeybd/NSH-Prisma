import { createServer as createHttpServer, type Server as HttpServer } from 'node:http'
import { connect as netConnect, type AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Server as SshServer, utils as sshUtils, type Connection } from 'ssh2'
import {
  SshKnownHosts,
  SshTunnel,
  normalizeFingerprint,
  resolveSshConfig,
  sshHostKeyFingerprint,
} from '../src/ssh-tunnel.js'

const HOST_KEY = readFileSync(new URL('./fixtures/ssh_host_ed25519', import.meta.url), 'utf8')
const PASSWORD = 'prisma-test-password'
const USERNAME = 'tester'

interface Harness {
  readonly tunnel?: SshTunnel
  readonly servers: Array<{ close: (callback?: (error?: Error) => void) => unknown }>
  readonly directory: string
}

const harnesses: Harness[] = []

afterEach(async () => {
  for (const harness of harnesses.splice(0)) {
    harness.tunnel?.stop()
    await Promise.all(harness.servers.map(server => new Promise<void>((resolvePromise) => {
      server.close(() => resolvePromise())
    })))
    rmSync(harness.directory, { recursive: true, force: true })
  }
})

function expectedFingerprint(): string {
  const parsed = sshUtils.parseKey(HOST_KEY)
  if (parsed instanceof Error) throw parsed
  return sshHostKeyFingerprint(parsed.getPublicSSH())
}

async function startPrismaMock(): Promise<{ server: HttpServer; port: number }> {
  const server = createHttpServer((request, response) => {
    if (request.url === '/api/auth/health') {
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ ok: true, multiuser: true, embedded: false }))
      return
    }
    response.statusCode = 404
    response.end('{}')
  })
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => resolvePromise())
  })
  return { server, port: (server.address() as AddressInfo).port }
}

async function startSshMock(prismaPort: number): Promise<{ server: SshServer; port: number }> {
  const server = new SshServer({ hostKeys: [HOST_KEY] }, (client: Connection) => {
    client.on('error', () => {
      // Rejected handshakes are expected in the mismatch test.
    })
    client.on('authentication', (context) => {
      if (context.method === 'password' && context.username === USERNAME && context.password === PASSWORD) {
        context.accept()
        return
      }
      if (context.method === 'none') {
        context.reject(['password'])
        return
      }
      context.reject()
    })
    client.on('ready', () => {
      client.on('tcpip', (accept, reject, info) => {
        if (info.destIP !== '127.0.0.1' || info.destPort !== prismaPort) {
          reject()
          return
        }
        const stream = accept()
        const upstream = netConnect(prismaPort, '127.0.0.1')
        upstream.on('error', () => stream.close())
        upstream.pipe(stream).pipe(upstream)
      })
    })
  })
  server.on('error', () => {
    // A client that aborts after the host-key check closes the socket early.
  })
  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => resolvePromise())
  })
  return { server, port: (server.address() as AddressInfo).port }
}

describe('resolveSshConfig', () => {
  it('applies defaults and reads environment credentials', () => {
    const previous = process.env.PRISMA_SSH_PASSWORD
    process.env.PRISMA_SSH_PASSWORD = PASSWORD
    try {
      const config = resolveSshConfig({ host: 'example.test', username: USERNAME })
      expect(config).toMatchObject({
        host: 'example.test',
        port: 22,
        username: USERNAME,
        password: PASSWORD,
        remoteHost: '127.0.0.1',
        remotePort: 18080,
        localPort: 0,
        autoReconnect: true,
      })
    } finally {
      if (previous === undefined) delete process.env.PRISMA_SSH_PASSWORD
      else process.env.PRISMA_SSH_PASSWORD = previous
    }
  })

  it('rejects connections without credentials', () => {
    const previous = process.env.PRISMA_SSH_PASSWORD
    delete process.env.PRISMA_SSH_PASSWORD
    try {
      let failure: unknown
      try {
        resolveSshConfig({ host: 'example.test', username: USERNAME })
      } catch (error) {
        failure = error
      }
      expect(failure).toMatchObject({ code: 'ssh-credentials-missing' })
    } finally {
      if (previous !== undefined) process.env.PRISMA_SSH_PASSWORD = previous
    }
  })
})

describe('SshKnownHosts', () => {
  it('persists normalized fingerprints per host and port', () => {
    const directory = mkdtempSync(join(tmpdir(), 'prisma-known-hosts-'))
    const file = join(directory, 'known.json')
    try {
      const store = new SshKnownHosts(file)
      store.set('Example.Test', 22, 'SHA256:abc=')
      expect(store.get('example.test', 22)).toBe('SHA256:abc')
      expect(store.get('example.test', 23)).toBeUndefined()
      expect(normalizeFingerprint('sha256/abc')).toBe('SHA256:abc')
    } finally {
      rmSync(directory, { recursive: true, force: true })
    }
  })
})

describe('SshTunnel', () => {
  it('forwards HTTP over password authentication and trusts the host key', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'prisma-ssh-'))
    const prisma = await startPrismaMock()
    const ssh = await startSshMock(prisma.port)
    const tunnel = new SshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: USERNAME,
      password: PASSWORD,
      remotePort: prisma.port,
      autoReconnect: false,
    }, { knownHostsFile: join(directory, 'known.json') })
    harnesses.push({ tunnel, servers: [prisma.server, ssh.server], directory })

    const url = await tunnel.start()
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/u)
    const response = await fetch(`${url}/api/auth/health`)
    expect(await response.json()).toMatchObject({ ok: true, multiuser: true, embedded: false })
    expect(new SshKnownHosts(join(directory, 'known.json')).get('127.0.0.1', ssh.port))
      .toBe(expectedFingerprint())
  }, 20_000)

  it('blocks a changed host key', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'prisma-ssh-mismatch-'))
    const prisma = await startPrismaMock()
    const ssh = await startSshMock(prisma.port)
    const known = join(directory, 'known.json')
    writeFileSync(known, JSON.stringify({ [`127.0.0.1:${ssh.port}`]: 'SHA256:not-the-real-key' }))
    const tunnel = new SshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: USERNAME,
      password: PASSWORD,
      remotePort: prisma.port,
      autoReconnect: false,
    }, { knownHostsFile: known })
    harnesses.push({ tunnel, servers: [prisma.server, ssh.server], directory })

    await expect(tunnel.start()).rejects.toMatchObject({ code: 'ssh-host-key-changed' })
  }, 20_000)

  it('reports authentication failures', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'prisma-ssh-auth-'))
    const prisma = await startPrismaMock()
    const ssh = await startSshMock(prisma.port)
    const tunnel = new SshTunnel({
      host: '127.0.0.1',
      port: ssh.port,
      username: USERNAME,
      password: 'wrong-password',
      remotePort: prisma.port,
      hostKeyFingerprint: expectedFingerprint(),
      autoReconnect: false,
    }, { knownHostsFile: join(directory, 'known.json') })
    harnesses.push({ tunnel, servers: [prisma.server, ssh.server], directory })

    await expect(tunnel.start()).rejects.toMatchObject({ code: 'ssh-connect-failed' })
  }, 20_000)
})
