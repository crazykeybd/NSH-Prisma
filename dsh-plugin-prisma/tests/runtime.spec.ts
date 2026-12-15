import { createServer, type Server } from 'node:http'
import { connect as netConnect, type AddressInfo } from 'node:net'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Server as SshServer, type Connection } from 'ssh2'
import {
  PrismaRuntime,
  prismaRuntime,
  releasePrismaRuntime,
  resolveDataRoot,
  resolvePrismaHome,
  resolveSharedRoot,
  withPrismaProject,
} from '../src/runtime.js'

function listen(server: Server): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (typeof address !== 'object' || address === null) {
        reject(new Error('The test server did not expose a port.'))
        return
      }
      resolvePromise(address.port)
    })
  })
}

function close(server: Server): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    server.close(error => {
      if (error === undefined) resolvePromise()
      else reject(error)
    })
  })
}

describe('Prisma runtime attachment', () => {
  it('finds a checkout beside an ancestor of the Host working directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-home-'))
    const checkout = join(root, 'Prisma', 'prisma')
    const cwd = join(root, 'dsh-desktop-master', 'dsh-desktop-next')
    try {
      mkdirSync(join(checkout, 'api'), { recursive: true })
      mkdirSync(cwd, { recursive: true })
      writeFileSync(join(checkout, 'api', 'server.py'), '', 'utf8')

      expect(resolvePrismaHome(undefined, cwd, {})).toBe(checkout)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('prefers an explicit or environment checkout over discovery', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-home-'))
    const configured = join(root, 'configured')
    const environment = join(root, 'environment')
    const discovered = join(root, 'Prisma', 'prisma')
    try {
      for (const checkout of [configured, environment, discovered]) {
        mkdirSync(join(checkout, 'api'), { recursive: true })
        writeFileSync(join(checkout, 'api', 'server.py'), '', 'utf8')
      }

      expect(resolvePrismaHome(configured, root, { PRISMA_HOME: environment })).toBe(configured)
      expect(resolvePrismaHome(undefined, root, { PRISMA_HOME: environment })).toBe(environment)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reuses a healthy embedded server from the port file and detaches without killing it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-runtime-'))
    const home = join(root, 'prisma')
    const dataRoot = join(root, 'data')
    const server = createServer((req, res) => {
      if (req.url !== '/api/auth/health') {
        res.statusCode = 404
        res.end()
        return
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify({
        ok: true,
        embedded: true,
        multiuser: false,
        server_time: new Date().toISOString(),
      }))
    })
    try {
      mkdirSync(join(home, 'api'), { recursive: true })
      mkdirSync(join(home, 'config'), { recursive: true })
      mkdirSync(join(home, 'inputs'), { recursive: true })
      mkdirSync(join(dataRoot, 'log'), { recursive: true })
      writeFileSync(join(home, 'api', 'server.py'), '', 'utf8')
      const port = await listen(server)
      const url = `http://127.0.0.1:${String(port)}`
      writeFileSync(join(dataRoot, 'log', 'dsh-port.json'), JSON.stringify({
        schema: 1,
        app: 'prisma',
        pid: process.pid,
        host: '127.0.0.1',
        port,
        url,
        started_at: '2026-12-08T00:00:00.000Z',
        embedded: true,
        python: 'test-python',
        data_root: dataRoot,
      }), 'utf8')

      const runtime = new PrismaRuntime({
        home,
        dataRoot,
        python: 'a-python-that-must-not-be-resolved',
      })
      const started = await runtime.start()
      expect(started).toMatchObject({
        status: 'ready',
        ownership: 'attached',
        url,
        pid: process.pid,
        python: 'test-python',
        startedAt: '2026-12-08T00:00:00.000Z',
      })

      const stopped = await runtime.stop()
      expect(stopped).toMatchObject({ status: 'stopped' })
      expect(stopped.url).toBeUndefined()

      const health = await fetch(`${url}/api/auth/health`)
      expect(health.ok).toBe(true)
    } finally {
      await close(server)
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('attaches to a remote multiuser server, logs in and re-authenticates after 401', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-remote-'))
    const workspace = join(root, 'workspace')
    let logins = 0
    let statusCalls = 0
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const send = (status: number, body: unknown): void => {
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(body))
      }
      if (url.pathname === '/api/auth/health') {
        send(200, { ok: true, embedded: false, multiuser: true })
        return
      }
      if (url.pathname === '/api/auth/login') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        const credentials = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          username?: string
          password?: string
        }
        if (credentials.username !== 'agent' || credentials.password !== 'secret') {
          send(401, { error: 'bad credentials', code: 'invalid_credentials' })
          return
        }
        logins += 1
        res.setHeader('set-cookie', 'prisma_session=session-1; Path=/; HttpOnly; SameSite=Lax')
        send(200, { ok: true, token: 'session-1' })
        return
      }
      if (!req.headers.cookie?.includes('prisma_session=session-1')) {
        send(401, { error: 'login required', code: 'unauthorized' })
        return
      }
      if (url.pathname === '/api/projects/activate') {
        send(200, { ok: true, current: { id: 'project-1', name: 'Project One' } })
        return
      }
      if (url.pathname === '/api/projects') {
        send(200, {
          current: { id: 'project-1', name: 'Project One' },
          projects: [{ id: 'project-1', name: 'Project One' }],
        })
        return
      }
      if (url.pathname === '/api/status') {
        statusCalls += 1
        if (statusCalls === 1) {
          send(401, { error: 'session expired', code: 'unauthorized' })
          return
        }
        send(200, { ok: true, project_id: 'project-1' })
        return
      }
      send(404, { error: 'not found', code: 'not_found' })
    })
    try {
      const port = await listen(server)
      const url = `http://127.0.0.1:${String(port)}`
      const runtime = new PrismaRuntime({
        remote: true,
        url,
        username: 'agent',
        password: 'secret',
        workspace,
        projectId: 'project-1',
      })

      const started = await runtime.start()
      expect(started).toMatchObject({
        status: 'ready',
        remote: true,
        ownership: 'attached',
        workspace,
        projectId: 'project-1',
        projectName: 'Project One',
      })
      expect(existsSync(join(workspace, '.prisma'))).toBe(false)

      const status = await runtime.api<{ project_id: string }>('/api/status')
      expect(status.project_id).toBe('project-1')
      expect(logins).toBe(2)
      expect(statusCalls).toBe(2)

      const stopped = await runtime.stop()
      expect(stopped).toMatchObject({ status: 'stopped' })
      expect(stopped.url).toBeUndefined()
      const health = await fetch(`${url}/api/auth/health`)
      expect(health.ok).toBe(true)
    } finally {
      await close(server)
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('activates a per-call remote project override inside one runtime', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-remote-project-'))
    const workspace = join(root, 'workspace')
    const projects = [
      { id: 'project-1', name: 'Project One' },
      { id: 'project-2', name: 'Project Two' },
    ]
    let active = projects[0]!
    const activations: string[] = []
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const send = (status: number, body: unknown): void => {
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(body))
      }
      if (url.pathname === '/api/auth/health') {
        send(200, { ok: true, embedded: false, multiuser: true })
        return
      }
      if (url.pathname === '/api/auth/login') {
        send(200, { ok: true, token: 'session-1' })
        return
      }
      if (url.pathname === '/api/projects/activate') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { project_id?: string }
        const project = projects.find(candidate => candidate.id === body.project_id)
        if (project === undefined) {
          send(404, { error: 'project not found', code: 'project_not_found' })
          return
        }
        active = project
        activations.push(project.id)
        send(200, { ok: true, current: project })
        return
      }
      if (url.pathname === '/api/projects') {
        send(200, { current: active, projects })
        return
      }
      if (url.pathname === '/api/status') {
        send(200, { ok: true, project_id: active.id })
        return
      }
      send(404, { error: 'not found', code: 'not_found' })
    })
    try {
      const port = await listen(server)
      const runtime = new PrismaRuntime({
        remote: true,
        url: `http://127.0.0.1:${String(port)}`,
        username: 'agent',
        password: 'secret',
        workspace,
        projectId: 'project-1',
      })
      await runtime.start()
      activations.length = 0

      const first = await runtime.api<{ project_id: string }>('/api/status')
      expect(first.project_id).toBe('project-1')

      const second = await withPrismaProject(
        { id: 'project-2' },
        () => runtime.api<{ project_id: string }>('/api/status'),
      )
      expect(second.project_id).toBe('project-2')

      const returned = await runtime.api<{ project_id: string }>('/api/status')
      expect(returned.project_id).toBe('project-1')
      expect(activations).toEqual(['project-1', 'project-2', 'project-1'])

      await runtime.stop()
    } finally {
      await close(server)
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('attaches without an active project so the Agent can create the first one', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-remote-create-'))
    const workspace = join(root, 'workspace')
    const projects: { id: string; name: string }[] = []
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const send = (status: number, body: unknown): void => {
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(body))
      }
      if (url.pathname === '/api/auth/health') {
        send(200, { ok: true, embedded: false, multiuser: true })
        return
      }
      if (url.pathname === '/api/auth/login') {
        send(200, { ok: true, token: 'session-1' })
        return
      }
      if (url.pathname === '/api/projects') {
        send(200, { current: null, projects })
        return
      }
      if (url.pathname === '/api/projects/create') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { name?: string }
        const project = { id: 'created-project', name: body.name ?? 'Created' }
        projects.push(project)
        send(200, { ok: true, current: project })
        return
      }
      send(404, { error: 'not found', code: 'not_found' })
    })
    try {
      const port = await listen(server)
      const runtime = new PrismaRuntime({
        remote: true,
        url: `http://127.0.0.1:${String(port)}`,
        username: 'agent',
        password: 'secret',
        workspace,
      })
      const started = await runtime.start()
      expect(started.status).toBe('ready')
      expect(started.remote).toBe(true)
      expect(started.projectId).toBeUndefined()

      const created = await runtime.api<{ current: { id: string; name: string } }>('/api/projects/create', {
        method: 'POST',
        body: { name: 'NUSOLSYS', software_key: 'nusolsyslmr' },
        skipProjectActivation: true,
      })
      expect(created.current).toEqual({ id: 'created-project', name: 'NUSOLSYS' })

      await runtime.stop()
    } finally {
      await close(server)
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('opens its own SSH tunnel for a remote server', async () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-ssh-'))
    const workspace = join(root, 'workspace')
    const hostKey = readFileSync(new URL('./fixtures/ssh_host_ed25519', import.meta.url), 'utf8')
    const prisma = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const send = (status: number, body: unknown): void => {
        res.statusCode = status
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(body))
      }
      if (url.pathname === '/api/auth/health') {
        send(200, { ok: true, embedded: false, multiuser: true })
        return
      }
      if (url.pathname === '/api/auth/login') {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(Buffer.from(chunk))
        const credentials = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          username?: string
          password?: string
        }
        if (credentials.username !== 'agent' || credentials.password !== 'secret') {
          send(401, { error: 'bad credentials', code: 'invalid_credentials' })
          return
        }
        send(200, { ok: true, token: 'session-ssh' })
        return
      }
      if (!req.headers.cookie?.includes('prisma_session=session-ssh')) {
        send(401, { error: 'login required', code: 'unauthorized' })
        return
      }
      if (url.pathname === '/api/projects/activate') {
        send(200, { ok: true, current: { id: 'project-1', name: 'Project One' } })
        return
      }
      send(404, { error: 'not found', code: 'not_found' })
    })
    const prismaPort = await listen(prisma)
    let sshPassword = ''
    const ssh = new SshServer({ hostKeys: [hostKey] }, (client: Connection) => {
      client.on('error', () => { /* rejected handshakes are expected */ })
      client.on('authentication', (context) => {
        if (context.method === 'password' && context.username === 'tester') {
          sshPassword = context.password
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
          if (info.destPort !== prismaPort) {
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
    ssh.on('error', () => { /* the client may abort during host-key checks */ })
    await new Promise<void>((resolvePromise, rejectPromise) => {
      ssh.once('error', rejectPromise)
      ssh.listen(0, '127.0.0.1', () => resolvePromise())
    })
    const sshPort = (ssh.address() as AddressInfo).port
    const runtime = new PrismaRuntime({
      remote: true,
      username: 'agent',
      password: 'secret',
      projectId: 'project-1',
      workspace,
      sharedRoot: join(root, 'shared'),
      ssh: {
        host: '127.0.0.1',
        port: sshPort,
        username: 'tester',
        password: 'ssh-secret',
        remotePort: prismaPort,
        autoReconnect: false,
      },
    })
    try {
      const started = await runtime.start()
      expect(started).toMatchObject({
        status: 'ready',
        remote: true,
        ownership: 'attached',
        projectId: 'project-1',
        projectName: 'Project One',
      })
      expect(started.ssh?.localPort).toBeGreaterThan(0)
      expect(sshPassword).toBe('ssh-secret')

      const stopped = await runtime.stop()
      expect(stopped).toMatchObject({ status: 'stopped' })
      expect(stopped.ssh).toBeUndefined()
    } finally {
      await runtime.stop()
      await new Promise<void>((resolvePromise) => { ssh.close(() => resolvePromise()) })
      await close(prisma)
      rmSync(root, { recursive: true, force: true })
    }
  }, 20_000)
})

describe('Prisma workspace layout', () => {
  it('puts every workspace project under <workspace>/.prisma', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-workspace-'))
    const workspace = join(root, 'agent-workspace')
    const home = join(root, 'Prisma', 'prisma')
    try {
      expect(resolveDataRoot(join(root, 'ignored-data'), home, workspace)).toBe(join(workspace, '.prisma'))
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('resolves the shared software library outside every workspace', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-shared-'))
    const configured = join(root, 'shared')
    const environment = join(root, 'environment-shared')
    const previous = process.env.PRISMA_SHARED_ROOT
    try {
      expect(resolveSharedRoot(configured)).toBe(configured)
      process.env.PRISMA_SHARED_ROOT = environment
      expect(resolveSharedRoot()).toBe(environment)
    } finally {
      if (previous === undefined) delete process.env.PRISMA_SHARED_ROOT
      else process.env.PRISMA_SHARED_ROOT = previous
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps one runtime per workspace and shares it within that workspace', () => {
    const root = mkdtempSync(join(tmpdir(), 'dsh-prisma-registry-'))
    const left = join(root, 'left')
    const right = join(root, 'right')
    const leftRuntime = prismaRuntime({ workspace: left })
    const rightRuntime = prismaRuntime({ workspace: right })
    try {
      expect(leftRuntime).not.toBe(rightRuntime)
      expect(prismaRuntime({ workspace: left })).toBe(leftRuntime)
    } finally {
      releasePrismaRuntime(leftRuntime)
      releasePrismaRuntime(rightRuntime)
      rmSync(root, { recursive: true, force: true })
    }
  })
})
