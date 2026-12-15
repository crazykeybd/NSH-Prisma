import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'

const runtime = vi.hoisted(() => ({
  state: { status: 'stopped', logTail: [] as string[] } as Record<string, unknown>,
}))

vi.mock('../src/runtime.js', () => {
  class PrismaRuntimeError extends Error {
    readonly code: string
    constructor(code: string, message: string) {
      super(message)
      this.code = code
    }
  }
  const instance = {
    start: async () => {
      runtime.state = { status: 'ready', logTail: [] }
      return runtime.state
    },
    stop: async () => {
      runtime.state = { status: 'stopped', logTail: [] }
      return runtime.state
    },
    refresh: async () => runtime.state,
    snapshot: () => runtime.state,
  }
  return {
    PrismaRuntimeError,
    prismaRuntime: () => instance,
    releasePrismaRuntime: () => {},
    stopAllPrismaRuntimes: async () => {},
  }
})

import {
  registerPrismaRoutes,
  ROUTE_SSH,
  ROUTE_SSH_DISCONNECT,
  ROUTE_SSH_FORGET,
} from '../src/host/routes.js'
import { SSH_PROFILE_RECORD, type SshCredentialRecord, type SshCredentialStore } from '../src/host/ssh-store.js'

class MemoryCredentials implements SshCredentialStore {
  record: SshCredentialRecord | undefined

  async readRecord(key: string): Promise<SshCredentialRecord | undefined> {
    expect(key).toBe(SSH_PROFILE_RECORD)
    return this.record
  }

  async modifyRecord(
    key: string,
    mutate: (current: SshCredentialRecord | undefined) => Promise<SshCredentialRecord | undefined>,
  ): Promise<SshCredentialRecord | undefined> {
    expect(key).toBe(SSH_PROFILE_RECORD)
    const next = await mutate(this.record)
    if (next !== undefined) this.record = next
    return next
  }
}

interface Router {
  readonly handlers: Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>
  readonly account: MemoryCredentials
  readonly dispose: () => void
}

function router(account: MemoryCredentials): Router {
  const handlers = new Map<string, (req: IncomingMessage, res: ServerResponse) => Promise<void>>()
  const ctx = {
    webServer: {
      port: 4310,
      register: (route: {
        readonly path: string
        readonly handler: (req: IncomingMessage, res: ServerResponse) => Promise<void>
      }) => {
        handlers.set(route.path, route.handler)
        return () => { handlers.delete(route.path) }
      },
    },
    get: (name: string) => name === 'credentials' ? account : undefined,
    logger: () => ({ warn: () => {} }),
  } as unknown as Context
  return { handlers, account, dispose: registerPrismaRoutes(ctx, {}) }
}

function request(method: string, url: string, body?: unknown): IncomingMessage {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  return {
    method,
    url,
    headers: { host: '127.0.0.1:4310', origin: 'http://127.0.0.1:4310' },
    socket: { remoteAddress: '127.0.0.1' },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) yield chunk
    },
  } as unknown as IncomingMessage
}

async function call(
  target: Router,
  path: string,
  method: string,
  body?: unknown,
): Promise<{ readonly status: number; readonly body: Record<string, unknown> }> {
  let text = ''
  const res = {
    statusCode: 0,
    destroyed: false,
    setHeader: () => {},
    end: (value: unknown) => { text = String(value) },
  } as unknown as ServerResponse
  const handler = target.handlers.get(path)
  if (handler === undefined) throw new Error(`route not registered: ${path}`)
  await handler(request(method, path, body), res)
  return { status: res.statusCode, body: JSON.parse(text) as Record<string, unknown> }
}

const connectBody = {
  host: '192.168.41.128',
  port: 22,
  username: 'root',
  authMethod: 'password',
  password: 'ssh-secret',
  remotePort: 18_080,
  prismaUsername: 'prisma-user',
  prismaPassword: 'prisma-secret',
  projectId: 'project-1',
  projectName: 'Cases',
  remember: true,
}

describe('Prisma SSH routes', () => {
  it('persists a successful connection and restores it after a restart', async () => {
    const account = new MemoryCredentials()
    const first = router(account)
    expect((await call(first, ROUTE_SSH, 'POST', connectBody)).status).toBe(200)
    expect(account.record?.payload).toBeDefined()

    const settings = (await call(first, ROUTE_SSH, 'GET')).body
    expect(settings).toMatchObject({
      configured: true,
      source: 'dialog',
      remembered: true,
      host: '192.168.41.128',
      port: 22,
      username: 'root',
      authMethod: 'password',
      hasPassword: true,
      hasPrismaPassword: true,
      prismaUsername: 'prisma-user',
      projectId: 'project-1',
      projectName: 'Cases',
    })
    first.dispose()

    const restarted = router(account)
    const restored = (await call(restarted, ROUTE_SSH, 'GET')).body
    expect(restored).toMatchObject({
      host: '192.168.41.128',
      username: 'root',
      remembered: true,
      hasPassword: true,
      prismaUsername: 'prisma-user',
    })
    restarted.dispose()
  })

  it('keeps the saved profile after disconnect and clears it on forget', async () => {
    const account = new MemoryCredentials()
    const target = router(account)
    await call(target, ROUTE_SSH, 'POST', connectBody)

    expect((await call(target, ROUTE_SSH_DISCONNECT, 'POST', {})).status).toBe(200)
    const afterDisconnect = (await call(target, ROUTE_SSH, 'GET')).body
    expect(afterDisconnect).toMatchObject({
      remembered: true,
      host: '192.168.41.128',
      hasPassword: true,
    })

    expect((await call(target, ROUTE_SSH_FORGET, 'POST', {})).status).toBe(200)
    const afterForget = (await call(target, ROUTE_SSH, 'GET')).body
    expect(afterForget).toMatchObject({
      configured: false,
      source: 'none',
    })
    expect(afterForget.remembered).toBeUndefined()
    expect(account.record?.payload).toMatchObject({ version: 1, profiles: {} })
    target.dispose()
  })

  it('does not persist when remember is false', async () => {
    const account = new MemoryCredentials()
    const target = router(account)
    expect((await call(target, ROUTE_SSH, 'POST', { ...connectBody, remember: false })).status).toBe(200)
    expect(account.record).toBeUndefined()
    expect((await call(target, ROUTE_SSH, 'GET')).body.remembered).toBeUndefined()
    target.dispose()
  })

  it('does not reuse a saved password for a different server', async () => {
    const account = new MemoryCredentials()
    const target = router(account)
    await call(target, ROUTE_SSH, 'POST', connectBody)

    const moved = await call(target, ROUTE_SSH, 'POST', {
      ...connectBody,
      host: '192.168.41.129',
      password: undefined,
    })
    expect(moved.status).toBe(503)
    expect(moved.body).toMatchObject({ code: 'ssh-password-missing' })

    const settings = (await call(target, ROUTE_SSH, 'GET')).body
    expect(settings.host).toBe('192.168.41.128')
    target.dispose()
  })
})
