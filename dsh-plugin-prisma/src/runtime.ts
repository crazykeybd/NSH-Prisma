/**
 * One managed Prisma server per Agent workspace (or one shared server in the
 * legacy global mode).
 *
 * Prisma is a Python application. The Host owns its lifetime: it resolves the
 * checkout and a Python with Prisma's dependencies, seeds a writable data root
 * under the DSH home, starts the server on an OS-assigned loopback port, waits
 * for its port file and health endpoint, and terminates the whole process tree
 * on stop or plugin disposal. The embedded flag makes Prisma reject every
 * `/api/ai/*` route so the DSH Agent stays the only assistant.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { PrismaFailure, PrismaRuntimeState, PrismaRuntimeStatus } from './api-types.js'
import {
  SshTunnel,
  SshTunnelError,
  sshConfigured,
  type PrismaSshConfig,
} from './ssh-tunnel.js'

const START_TIMEOUT_MS = 90_000
const HEALTH_TIMEOUT_MS = 30_000
const POLL_MS = 150
const LOG_TAIL_LIMIT = 80
const LOG_MAX_BYTES = 8 * 1024 * 1024

/** One remote Prisma project selected for a single Agent call. */
export interface PrismaRemoteProject {
  readonly id?: string
  readonly name?: string
}

const projectOverride = new AsyncLocalStorage<PrismaRemoteProject | undefined>()

/**
 * Run one Prisma tool operation against a session-selected remote project.
 *
 * The runtime itself is shared by every Session in one workspace, so the
 * selection travels through AsyncLocalStorage instead of mutable runtime
 * state. Calls without a context keep the workspace-bound project.
 */
export function withPrismaProject<T>(project: PrismaRemoteProject | undefined, run: () => T): T {
  return projectOverride.run(project, run)
}

/** The remote project selected for the current Agent call, if any. */
export function currentPrismaProject(): PrismaRemoteProject | undefined {
  return projectOverride.getStore()
}

/** Explicit overrides for one deployment. */
export interface PrismaRuntimeConfig {
  /** Prisma application checkout (`.../Prisma/prisma`). */
  readonly home?: string
  /** Python executable that can import openpyxl and yaml. */
  readonly python?: string
  /** Writable data root; defaults to `<DSH home>/prisma` outside workspace mode. */
  readonly dataRoot?: string
  /** Agent workspace; its `.prisma` directory becomes the Prisma project root. */
  readonly workspace?: string
  /** Shared NSH Prisma root; its `software-library` is shared by every workspace. */
  readonly sharedRoot?: string
  /** Attach to an already-running embedded Prisma instead of spawning one. */
  readonly url?: string
  /**
   * Attach to a remote Prisma server instead of spawning one. This is required
   * for a non-loopback URL and for a multiuser server whose health endpoint
   * reports `embedded: false`.
   */
  readonly remote?: boolean
  /** Remote Prisma username. Passwords should come from the environment. */
  readonly username?: string
  /** Remote Prisma password. Never write this into logs or diagnostics. */
  readonly password?: string
  /** Project id to activate after logging in to a remote server. */
  readonly projectId?: string
  /** Project display name to resolve when no project id is configured. */
  readonly projectName?: string
  /**
   * Per-workspace remote projects. Keys are absolute workspace paths or their
   * basenames; values name the project to activate for that workspace.
   */
  readonly projects?: Readonly<Record<string, PrismaRemoteProject>>
  /**
   * SSH endpoint for the remote Prisma service. When set (and `remote` is not
   * false), the Host opens its own port-forwarding tunnel instead of requiring
   * an external `ssh -L` process or a pre-forwarded `url`.
   */
  readonly ssh?: PrismaSshConfig
}

/** Options for one call through {@link PrismaRuntime.api}. */
export interface PrismaApiOptions {
  readonly method?: string
  readonly body?: unknown
  readonly timeoutMs?: number
  /**
   * Administrative calls that manage projects must not activate the current
   * project first. Normal data calls keep the default activation guard.
   */
  readonly skipProjectActivation?: boolean
}

/** A structured runtime failure the routes and tools can report. */
export class PrismaRuntimeError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'PrismaRuntimeError'
  }

  get detail(): PrismaFailure {
    return { code: this.code, message: this.message }
  }
}

interface PortFile {
  readonly schema?: number
  readonly pid?: number
  readonly host?: string
  readonly port?: number
  readonly url?: string
  readonly started_at?: string
  readonly app?: string
  readonly embedded?: boolean
  readonly python?: string
  readonly data_root?: string
}

interface PythonInvocation {
  readonly command: string
  readonly args: readonly string[]
  readonly label: string
}

interface Health {
  readonly ok?: boolean
  readonly embedded?: boolean
  readonly multiuser?: boolean
  readonly server_time?: string
}

const runtimes = new Map<string, PrismaRuntime>()
const remoteQueues = new Map<string, Promise<unknown>>()

/**
 * One runtime per Agent workspace. Sessions in the same workspace share the
 * managed server; different workspaces get independent processes and ports so
 * their `.prisma` roots never mix.
 */
export function prismaRuntime(config: PrismaRuntimeConfig = {}): PrismaRuntime {
  const key = runtimeKey(config.workspace)
  let runtime = runtimes.get(key)
  if (runtime === undefined) {
    runtime = new PrismaRuntime(config)
    runtimes.set(key, runtime)
  } else {
    runtime.configure(config)
  }
  return runtime
}

/** Release one stopped runtime so a later call can start a fresh process. */
export function releasePrismaRuntime(runtime: PrismaRuntime): void {
  for (const [key, value] of runtimes) {
    if (value === runtime) runtimes.delete(key)
  }
}

/** Stop every workspace runtime; used when the owning plugin scope is disposed. */
export async function stopAllPrismaRuntimes(): Promise<void> {
  const active = [...runtimes.values()]
  await Promise.allSettled(active.map(runtime => runtime.stop()))
  for (const runtime of active) releasePrismaRuntime(runtime)
}

function runtimeKey(workspace: string | undefined): string {
  const value = workspace?.trim()
  if (value === undefined || value === '') return ''
  const resolved = resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export class PrismaRuntime {
  private config: PrismaRuntimeConfig
  private child: ChildProcess | undefined
  private status: PrismaRuntimeStatus = 'stopped'
  private url: string | undefined
  private pid: number | undefined
  private ownership: 'managed' | 'attached' | undefined
  private pythonLabel: string | undefined
  private home: string | undefined
  private dataRoot: string | undefined
  private workspace: string | undefined
  private workspaceRoot: string | undefined
  private sharedRoot: string | undefined
  private workspaceMode = false
  private remote = false
  private multiuser = false
  private projectId: string | undefined
  private projectName: string | undefined
  private ssh: SshTunnel | undefined
  private sshEndpoint: { host: string; port: number; localPort: number } | undefined
  private sessionToken: string | undefined
  private startedAt: string | undefined
  private failure: PrismaFailure | undefined
  private readonly logTail: string[] = []
  private starting: Promise<PrismaRuntimeState> | undefined
  private stopping: Promise<PrismaRuntimeState> | undefined

  constructor(config: PrismaRuntimeConfig = {}) {
    this.config = config
  }

  configure(config: PrismaRuntimeConfig): void {
    this.config = { ...this.config, ...config }
  }

  snapshot(): PrismaRuntimeState {
    return {
      status: this.status,
      ...(this.url === undefined ? {} : { url: this.url }),
      ...(this.pid === undefined ? {} : { pid: this.pid }),
      ...(this.ownership === undefined ? {} : { ownership: this.ownership }),
      ...(this.home === undefined ? {} : { home: this.home }),
      ...(this.dataRoot === undefined ? {} : { dataRoot: this.dataRoot }),
      ...(this.workspace === undefined ? {} : { workspace: this.workspace }),
      ...(this.workspaceRoot === undefined ? {} : { workspaceRoot: this.workspaceRoot }),
      ...(this.sharedRoot === undefined ? {} : { sharedRoot: this.sharedRoot }),
      ...(this.workspaceMode ? { workspaceMode: true } : {}),
      ...(this.remote ? { remote: true } : {}),
      ...(this.projectId === undefined ? {} : { projectId: this.projectId }),
      ...(this.projectName === undefined ? {} : { projectName: this.projectName }),
      ...(this.sshEndpoint === undefined ? {} : { ssh: this.sshEndpoint }),
      ...(this.pythonLabel === undefined ? {} : { python: this.pythonLabel }),
      ...(this.startedAt === undefined ? {} : { startedAt: this.startedAt }),
      ...(this.failure === undefined ? {} : { error: this.failure }),
      logTail: [...this.logTail],
    }
  }

  /** Start Prisma once; concurrent callers share the same attempt. */
  async start(): Promise<PrismaRuntimeState> {
    if (this.status === 'ready' && this.url !== undefined) {
      if (this.ownership === 'attached') await this.refresh()
      if (this.status === 'ready' && this.url !== undefined) return this.snapshot()
    }
    if (this.starting !== undefined) return await this.starting
    if (this.stopping !== undefined) await this.stopping
    this.starting = this.doStart()
    try {
      return await this.starting
    } finally {
      this.starting = undefined
    }
  }

  /** Ensure a ready server and return its base URL. */
  async ensureStarted(): Promise<string> {
    const state = await this.start()
    if (state.url === undefined) {
      throw new PrismaRuntimeError('prisma-start-failed', 'Prisma started without publishing a URL.')
    }
    return state.url
  }

  /** True when this runtime targets a remote server, before or after start. */
  isRemote(): boolean {
    return this.remote || this.remoteConfigured()
  }

  /** Re-check an attached server so state reads do not report a dead process. */
  async refresh(): Promise<PrismaRuntimeState> {
    if (this.status !== 'ready' || this.ownership !== 'attached' || this.url === undefined) {
      return this.snapshot()
    }
    const health = await probeHealth(this.url)
    if (health?.ok === true && (this.remote || health.embedded === true)) return this.snapshot()
    this.status = 'stopped'
    this.url = undefined
    this.pid = undefined
    this.ownership = undefined
    this.startedAt = undefined
    this.clearRemoteSession()
    this.stopTunnel()
    this.pushLog('[dsh] attached Prisma is no longer reachable')
    return this.snapshot()
  }

  /** Stop the managed process tree; safe to call repeatedly. */
  async stop(): Promise<PrismaRuntimeState> {
    if (this.stopping !== undefined) return await this.stopping
    this.stopping = this.doStop()
    try {
      return await this.stopping
    } finally {
      this.stopping = undefined
    }
  }

  /** Call one Prisma REST route through the current base URL. */
  async api<T>(path: string, options: PrismaApiOptions = {}): Promise<T> {
    const base = await this.ensureStarted()
    if (this.remote) {
      return await withRemoteLock(this.remoteLockKey(), async () =>
        await this.apiAttempt<T>(base, path, options))
    }
    return await this.apiAttempt<T>(base, path, options)
  }

  private async apiAttempt<T>(
    base: string,
    path: string,
    options: PrismaApiOptions,
  ): Promise<T> {
    let response: Response | undefined
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (
        this.remote
        && options.skipProjectActivation !== true
        && !(path === '/api/projects' && !this.hasRemoteProject())
      ) {
        try {
          await this.activateRemoteProject(currentPrismaProject())
        } catch (cause) {
          if (attempt === 0 && unauthorized(cause)) {
            await this.login()
            continue
          }
          throw cause
        }
      }
      response = await this.send(base, path, options)
      if (response.status === 401 && attempt === 0 && this.remote) {
        this.sessionToken = undefined
        await this.login()
        continue
      }
      break
    }
    if (response === undefined) {
      throw new PrismaRuntimeError('prisma-unreachable', `Prisma request ${path} was not sent.`)
    }
    return await this.parseResponse<T>(path, response)
  }

  private remoteLockKey(): string {
    const username = resolveRemoteCredentials(this.config).username ?? ''
    if (sshConfigured(this.config.ssh)) {
      const host = this.config.ssh?.host?.trim() || process.env.PRISMA_SSH_HOST?.trim() || ''
      const port = Number(this.config.ssh?.port ?? process.env.PRISMA_SSH_PORT ?? 22)
      return `ssh:${host.toLowerCase()}:${port}\u0000${username}`
    }
    return `${this.url ?? ''}\u0000${username}`
  }

  private hasRemoteProject(): boolean {
    const selected = currentPrismaProject()
    if (selected?.id !== undefined || selected?.name !== undefined) return true
    const project = resolveRemoteProject(this.config, this.workspace)
    return project.id !== undefined || project.name !== undefined
  }

  private remoteConfigured(): boolean {
    if (this.config.remote === false) return false
    if (this.config.remote === true) return true
    if (sshConfigured(this.config.ssh)) return true
    return (process.env.PRISMA_REMOTE_URL?.trim() ?? '') !== ''
  }

  private async send(
    base: string,
    path: string,
    options: { method?: string; body?: unknown; timeoutMs?: number },
  ): Promise<Response> {
    const headers: Record<string, string> = options.body === undefined
      ? { accept: 'application/json' }
      : { accept: 'application/json', 'content-type': 'application/json' }
    if (this.sessionToken !== undefined) {
      headers.cookie = `prisma_session=${this.sessionToken}`
    }
    try {
      return await fetch(new URL(path, base), {
        method: options.method ?? 'GET',
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 120_000),
      })
    } catch (cause) {
      throw new PrismaRuntimeError(
        'prisma-unreachable',
        `Prisma request ${path} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  }

  private async parseResponse<T>(path: string, response: Response): Promise<T> {
    const text = await response.text()
    let value: unknown
    try {
      value = text.trim() === '' ? {} : JSON.parse(text)
    } catch {
      throw new PrismaRuntimeError('prisma-invalid-response', `Prisma returned non-JSON for ${path}.`)
    }
    if (!response.ok) {
      const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
      const message = typeof record.error === 'string' ? record.error : `Prisma request ${path} failed (${response.status}).`
      const code = typeof record.code === 'string' ? record.code : `prisma-http-${response.status}`
      throw new PrismaRuntimeError(code, message)
    }
    return value as T
  }

  private async fetchRemoteJson<T>(
    path: string,
    options: { method?: string; body?: unknown; timeoutMs?: number } = {},
  ): Promise<T> {
    const base = this.url
    if (base === undefined) {
      throw new PrismaRuntimeError('prisma-remote-url', 'Remote Prisma has no base URL.')
    }
    return await this.parseResponse<T>(path, await this.send(base, path, options))
  }

  private async attachRemote(url: string): Promise<void> {
    this.pushLog(`[dsh] attaching to remote Prisma at ${url}`)
    const health = await this.waitForRemoteHealth(url)
    this.multiuser = health.multiuser === true
    this.remote = true
    this.markAttached(url, undefined)
    this.home = undefined
    this.dataRoot = undefined
    this.workspaceRoot = undefined
    this.sharedRoot = undefined
    this.pythonLabel = undefined
    if (this.multiuser) await this.login()
    try {
      await this.activateRemoteProject()
    } catch (cause) {
      if (!(cause instanceof PrismaRuntimeError) || cause.code !== 'prisma-remote-project') throw cause
      this.projectId = undefined
      this.projectName = undefined
      this.pushLog(`[dsh] remote Prisma attached without a project: ${cause.message}`)
    }
    this.status = 'ready'
    this.startedAt = new Date().toISOString()
    this.pushLog(`[dsh] remote Prisma ready at ${this.url ?? url}`)
  }

  private async login(): Promise<void> {
    if (!this.remote) return
    const base = this.url
    if (base === undefined) {
      throw new PrismaRuntimeError('prisma-remote-url', 'Remote Prisma has no base URL.')
    }
    const { username, password } = resolveRemoteCredentials(this.config)
    if (username === undefined || password === undefined) {
      if (this.multiuser) {
        throw new PrismaRuntimeError(
          'prisma-remote-credentials',
          'Remote multiuser Prisma requires PRISMA_REMOTE_USERNAME and PRISMA_REMOTE_PASSWORD (or plugin username/password).',
        )
      }
      return
    }
    let response: Response
    try {
      response = await fetch(new URL('/api/auth/login', base), {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(15_000),
      })
    } catch (cause) {
      throw new PrismaRuntimeError(
        'prisma-login-failed',
        `Prisma login failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
    const value = await this.readResponse(response)
    if (!response.ok) {
      const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
      const message = typeof record.error === 'string' ? record.error : `Prisma login failed (${response.status}).`
      const code = typeof record.code === 'string' ? record.code : 'prisma-login-failed'
      throw new PrismaRuntimeError(code, message)
    }
    const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
    const token = typeof record.token === 'string' && record.token !== ''
      ? record.token
      : cookieToken(response)
    if (token === undefined) {
      throw new PrismaRuntimeError('prisma-login-failed', 'Prisma login returned no session token.')
    }
    this.sessionToken = token
    this.pushLog(`[dsh] authenticated to remote Prisma as ${username}`)
  }

  private async activateRemoteProject(selected?: PrismaRemoteProject): Promise<void> {
    if (!this.remote) return
    let project = selected?.id !== undefined || selected?.name !== undefined
      ? selected
      : resolveRemoteProject(this.config, this.workspace)
    if (project.id === undefined && project.name === undefined) {
      const current = await this.fetchRemoteJson<{
        current?: { id?: string; name?: string }
      }>('/api/projects')
      if (current.current?.id !== undefined) {
        this.projectId = current.current.id
        if (current.current.name !== undefined) this.projectName = current.current.name
        this.pushLog(`[dsh] remote Prisma keeps its current project: ${this.projectName ?? this.projectId}`)
        return
      }
      throw new PrismaRuntimeError(
        'prisma-remote-project',
        'Remote Prisma has no active project. Set plugin projectId/projectName or add .prisma/remote.json in the workspace.',
      )
    }
    if (project.id === undefined) {
      const listing = await this.fetchRemoteJson<{
        projects?: readonly { id?: string; name?: string }[]
      }>('/api/projects')
      const match = listing.projects?.find(candidate => candidate.name === project.name)
      if (match?.id === undefined) {
        throw new PrismaRuntimeError(
          'prisma-remote-project',
          `Remote Prisma project not found: ${project.name ?? '(unnamed)'}`,
        )
      }
      project = {
        id: match.id,
        ...(match.name === undefined ? {} : { name: match.name }),
      }
    }
    const activated = await this.fetchRemoteJson<{
      current?: { id?: string; name?: string }
    }>('/api/projects/activate', {
      method: 'POST',
      body: { project_id: project.id },
    })
    const previousId = this.projectId
    const previousName = this.projectName
    this.projectId = activated.current?.id ?? project.id
    this.projectName = activated.current?.name ?? project.name
    if (this.projectId !== previousId || this.projectName !== previousName) {
      this.pushLog(`[dsh] remote Prisma project: ${this.projectName ?? this.projectId}`)
    }
  }

  private async waitForRemoteHealth(url: string): Promise<Health> {
    const deadline = Date.now() + HEALTH_TIMEOUT_MS
    let lastError = 'no response'
    while (Date.now() < deadline) {
      const health = await probeHealth(url)
      if (health?.ok === true) return health
      lastError = 'health endpoint did not report ok'
      await delay(POLL_MS)
    }
    throw new PrismaRuntimeError('prisma-health-timeout', `Remote Prisma did not become healthy: ${lastError}`)
  }

  private async readResponse(response: Response): Promise<unknown> {
    const text = await response.text()
    try {
      return text.trim() === '' ? {} : JSON.parse(text)
    } catch {
      throw new PrismaRuntimeError('prisma-invalid-response', 'Prisma returned non-JSON.')
    }
  }

  private clearRemoteSession(): void {
    this.sessionToken = undefined
    this.projectId = undefined
    this.projectName = undefined
    this.multiuser = false
  }

  private stopTunnel(): void {
    const tunnel = this.ssh
    this.ssh = undefined
    this.sshEndpoint = undefined
    if (tunnel === undefined) return
    tunnel.stop()
    this.pushLog('[dsh] SSH tunnel closed')
  }

  private async doStart(): Promise<PrismaRuntimeState> {
    this.stopTunnel()
    this.failure = undefined
    this.url = undefined
    this.pid = undefined
    this.ownership = undefined
    this.status = 'starting'
    this.logTail.length = 0
    this.home = undefined
    this.dataRoot = undefined
    this.workspaceRoot = undefined
    this.sharedRoot = undefined
    this.pythonLabel = undefined
    this.remote = false
    this.clearRemoteSession()
    try {
      const workspace = resolveWorkspace(this.config.workspace)
      this.workspace = workspace
      this.workspaceMode = workspace !== undefined
      if (this.remoteConfigured()) {
        this.workspaceMode = false
        let url: string | undefined
        if (sshConfigured(this.config.ssh)) {
          const sharedRoot = resolveSharedRoot(this.config.sharedRoot)
          const tunnel = new SshTunnel(this.config.ssh ?? {}, {
            knownHostsFile: join(sharedRoot, 'ssh-known-hosts.json'),
            onLog: message => this.pushLog(`[ssh] ${message}`),
            onStateChange: (state) => {
              if (state === 'disconnected') this.pushLog('[ssh] tunnel disconnected; reconnecting')
            },
          })
          this.ssh = tunnel
          url = await tunnel.start()
          this.sshEndpoint = {
            host: this.config.ssh?.host?.trim() || process.env.PRISMA_SSH_HOST?.trim() || '',
            port: Number(this.config.ssh?.port ?? process.env.PRISMA_SSH_PORT ?? 22),
            localPort: tunnel.listeningPort,
          }
          this.pushLog(`[dsh] SSH tunnel ready at ${url}`)
          if (this.config.url !== undefined) {
            this.pushLog('[dsh] config.url is ignored while config.ssh is set')
          }
        } else {
          url = resolveConfiguredUrl(this.config.url, true, true)
        }
        if (url === undefined) {
          throw new PrismaRuntimeError(
            'prisma-remote-url',
            'Remote Prisma requires config.ssh, config.url or PRISMA_REMOTE_URL.',
          )
        }
        this.remote = true
        if (workspace !== undefined) this.pushLog(`[dsh] Agent workspace: ${workspace}`)
        await this.attachRemote(url)
        return this.snapshot()
      }

      const home = resolvePrismaHome(this.config.home)
      const dataRoot = resolveDataRoot(this.config.dataRoot, home, workspace)
      const sharedRoot = resolveSharedRoot(this.config.sharedRoot)
      this.home = home
      this.dataRoot = dataRoot
      this.workspace = workspace
      this.workspaceRoot = workspace === undefined ? undefined : dataRoot
      this.sharedRoot = sharedRoot
      this.workspaceMode = workspace !== undefined
      this.pythonLabel = undefined
      this.prepareDataRoot()
      const logFile = join(dataRoot, 'log', 'server.log')
      const portFile = join(dataRoot, 'log', 'dsh-port.json')
      this.pushLog(`[dsh] Prisma checkout: ${home}`)
      this.pushLog(`[dsh] data root: ${dataRoot}`)
      if (workspace !== undefined) this.pushLog(`[dsh] Agent workspace: ${workspace}`)
      if (workspace !== undefined) this.pushLog(`[dsh] shared root: ${sharedRoot}`)

      const configuredUrl = this.workspaceMode
        ? resolveConfiguredUrl(this.config.url, false)
        : resolveConfiguredUrl(this.config.url)
      if (configuredUrl !== undefined) {
        this.pushLog(`[dsh] attaching to configured Prisma at ${configuredUrl}`)
        if (!await waitForEmbeddedHealth(configuredUrl, 8_000)) {
          throw new PrismaRuntimeError(
            'prisma-attach-failed',
            `Configured Prisma at ${configuredUrl} is not a healthy embedded instance.`,
          )
        }
        this.markAttached(configuredUrl, undefined)
        this.pushLog(`[dsh] attached at ${configuredUrl}`)
        return this.snapshot()
      }

      if (await this.adoptPublished(portFile)) {
        this.pushLog(`[dsh] reusing existing Prisma at ${this.url ?? ''}`)
        return this.snapshot()
      }

      const python = resolvePython(this.config.python)
      this.pythonLabel = python.label
      this.pushLog(`[dsh] python: ${python.label}`)
      this.pushLog(`[dsh] starting Prisma from ${home}`)
      const child = spawn(
        python.command,
        [...python.args, '-m', 'api.server', '--host', '127.0.0.1', '--port', '0', '--port-file', portFile],
        {
          cwd: home,
          env: {
            ...process.env,
            PRISMA_DATA_ROOT: dataRoot,
            PRISMA_EMBEDDED: '1',
            ...(workspace === undefined ? {} : {
              PRISMA_WORKSPACE_MODE: '1',
              PRISMA_WORKSPACE_NAME: basename(workspace),
              PRISMA_SHARED_ROOT: sharedRoot,
              PRISMA_SOFTWARE_LIBRARY_ROOT: join(sharedRoot, 'software-library'),
            }),
            PYTHONUNBUFFERED: '1',
            PYTHONIOENCODING: 'utf-8',
          },
          windowsHide: true,
          detached: process.platform !== 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )
      this.child = child
      this.pid = child.pid
      this.ownership = 'managed'
      let exited = false
      const append = (chunk: Buffer): void => {
        const text = chunk.toString('utf8')
        for (const line of text.split(/\r?\n/u)) {
          if (line.trim() !== '') this.pushLog(line)
        }
        this.appendLogFile(logFile, text)
      }
      child.stdout?.on('data', append)
      child.stderr?.on('data', append)
      child.once('exit', (code, signal) => {
        exited = true
        if (this.status === 'stopping' || this.status === 'stopped') return
        this.status = 'failed'
        this.failure = {
          code: 'prisma-exited',
          message: `Prisma exited unexpectedly (code ${code ?? 'null'}, signal ${signal ?? 'none'}).`,
        }
        this.pushLog(`[dsh] ${this.failure.message}`)
        if (this.child === child) this.child = undefined
        if (this.pid === child.pid) this.pid = undefined
        if (this.ownership === 'managed') this.ownership = undefined
      })
      const published = await this.waitForPortFile(portFile, logFile, () => exited)
      this.url = published
      await this.waitForHealth(published)
      this.status = 'ready'
      this.startedAt = new Date().toISOString()
      this.pushLog(`[dsh] ready at ${published}`)
      return this.snapshot()
    } catch (cause) {
      this.status = 'failed'
      this.url = undefined
      this.pid = undefined
      this.ownership = undefined
      this.clearRemoteSession()
      this.stopTunnel()
      const failure = cause instanceof PrismaRuntimeError
        ? cause.detail
        : cause instanceof SshTunnelError
          ? { code: cause.code, message: cause.message }
          : { code: 'prisma-start-failed', message: cause instanceof Error ? cause.message : String(cause) }
      this.failure = failure
      this.pushLog(`[dsh] start failed: ${failure.message}`)
      const child = this.child
      this.child = undefined
      if (child?.pid !== undefined) killTree(child.pid)
      throw new PrismaRuntimeError(failure.code, failure.message)
    }
  }

  private async doStop(): Promise<PrismaRuntimeState> {
    const child = this.child
    this.child = undefined
    if (child?.pid === undefined) {
      const attached = this.ownership === 'attached'
      const remote = this.remote
      this.status = 'stopped'
      this.url = undefined
      this.pid = undefined
      this.ownership = undefined
      this.startedAt = undefined
      this.failure = undefined
      this.clearRemoteSession()
      this.stopTunnel()
      this.remote = false
      if (remote) this.pushLog('[dsh] detached; remote Prisma was left running')
      else if (attached) this.pushLog('[dsh] detached; external Prisma was left running')
      return this.snapshot()
    }
    this.status = 'stopping'
    this.pushLog('[dsh] stopping Prisma')
    killTree(child.pid)
    await new Promise<void>(resolvePromise => {
      let settled = false
      const finish = (): void => {
        if (settled) return
        settled = true
        resolvePromise()
      }
      child.once('exit', finish)
      setTimeout(finish, 5_000)
    })
    this.status = 'stopped'
    this.url = undefined
    this.pid = undefined
    this.ownership = undefined
    this.startedAt = undefined
    this.failure = undefined
    this.clearRemoteSession()
    this.stopTunnel()
    this.remote = false
    this.pushLog('[dsh] Prisma stopped')
    return this.snapshot()
  }

  private prepareDataRoot(): void {
    const dataRoot = this.dataRoot
    const home = this.home
    if (dataRoot === undefined || home === undefined) {
      throw new PrismaRuntimeError('prisma-configuration', 'Prisma data root was not resolved.')
    }
    if (this.workspaceMode) {
      for (const child of ['inputs', 'data', 'test_cases', 'log', 'exports']) {
        mkdirSync(join(dataRoot, child), { recursive: true })
      }
      const sharedRoot = this.sharedRoot
      if (sharedRoot !== undefined) {
        seedDirectory(join(home, 'software-library'), join(sharedRoot, 'software-library'))
      }
      return
    }
    for (const child of ['config', 'inputs', 'projects', 'software-library', 'log', 'data']) {
      mkdirSync(join(dataRoot, child), { recursive: true })
    }
    seedDirectory(join(home, 'config'), join(dataRoot, 'config'))
    seedDirectory(join(home, 'inputs'), join(dataRoot, 'inputs'))
  }

  private async adoptPublished(portFile: string): Promise<boolean> {
    const published = readPortFile(portFile)
    if (published === undefined) return false
    const url = portFileUrl(published)
    if (url === undefined) {
      this.pushLog('[dsh] ignoring an invalid Prisma port file')
      rmSync(portFile, { force: true })
      return false
    }
    this.pushLog(`[dsh] checking published Prisma at ${url}`)
    if (!await waitForEmbeddedHealth(url, 5_000)) {
      this.pushLog('[dsh] ignoring a stale or non-embedded Prisma port file')
      rmSync(portFile, { force: true })
      return false
    }
    this.markAttached(url, published)
    return true
  }

  private markAttached(url: string, published: PortFile | undefined): void {
    this.url = url.replace(/\/$/u, '')
    this.pid = published?.pid
    this.ownership = 'attached'
    this.status = 'ready'
    this.failure = undefined
    this.pythonLabel = published?.python
    this.startedAt = published?.started_at ?? new Date().toISOString()
  }

  private async waitForPortFile(portFile: string, logFile: string, exited: () => boolean): Promise<string> {
    const deadline = Date.now() + START_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (exited()) {
        throw new PrismaRuntimeError('prisma-exited', this.withLog('Prisma exited before publishing its port file.', logFile))
      }
      const published = readPortFile(portFile)
      if (published !== undefined) {
        if (published.port === undefined && published.url === undefined) {
          throw new PrismaRuntimeError('prisma-port-file', 'Prisma published an invalid port file.')
        }
        return published.url ?? `http://${published.host ?? '127.0.0.1'}:${String(published.port)}`
      }
      await delay(POLL_MS)
    }
    throw new PrismaRuntimeError(
      'prisma-start-timeout',
      this.withLog(`Prisma did not publish its port file within ${String(START_TIMEOUT_MS / 1000)}s.`, logFile),
    )
  }

  private async waitForHealth(url: string): Promise<void> {
    const deadline = Date.now() + HEALTH_TIMEOUT_MS
    let lastError = 'no response'
    while (Date.now() < deadline) {
      try {
        const response = await fetch(new URL('/api/auth/health', url), { signal: AbortSignal.timeout(3_000) })
        if (response.ok) return
        lastError = `HTTP ${String(response.status)}`
      } catch (cause) {
        lastError = cause instanceof Error ? cause.message : String(cause)
      }
      await delay(POLL_MS)
    }
    throw new PrismaRuntimeError('prisma-health-timeout', `Prisma did not become healthy: ${lastError}`)
  }

  private withLog(message: string, logFile: string): string {
    try {
      const text = readFileSync(logFile, 'utf8')
      const tail = text.split(/\r?\n/u).filter(line => line.trim() !== '').slice(-8).join(' | ')
      return tail === '' ? message : `${message} Log: ${tail}`
    } catch {
      return message
    }
  }

  private pushLog(line: string): void {
    this.logTail.push(line.slice(0, 2_000))
    if (this.logTail.length > LOG_TAIL_LIMIT) this.logTail.splice(0, this.logTail.length - LOG_TAIL_LIMIT)
  }

  private appendLogFile(logFile: string, text: string): void {
    try {
      const size = existsSync(logFile) ? statSync(logFile).size : 0
      if (size > LOG_MAX_BYTES) writeFileSync(logFile, '')
      appendFileSync(logFile, text, 'utf8')
    } catch {
      // Logging must never take the server down.
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolvePromise => setTimeout(resolvePromise, ms))
}

/**
 * Serialize activate-and-call sequences for workspaces sharing one remote
 * account. Prisma stores the active project per user, not per session, so two
 * concurrent workspaces with the same account would otherwise overwrite each
 * other's selection.
 */
function withRemoteLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = remoteQueues.get(key) ?? Promise.resolve()
  const current = previous.catch(() => {}).then(task)
  remoteQueues.set(key, current)
  return current.finally(() => {
    if (remoteQueues.get(key) === current) remoteQueues.delete(key)
  })
}

function unauthorized(cause: unknown): boolean {
  return cause instanceof PrismaRuntimeError
    && (cause.code === 'unauthorized' || cause.code === 'prisma-http-401' || cause.code === 'login_required')
}

function resolveConfiguredUrl(
  configured: string | undefined,
  allowEnvironment = true,
  allowRemote = false,
): string | undefined {
  const value = configured?.trim()
    || (allowRemote ? process.env.PRISMA_REMOTE_URL?.trim() : undefined)
    || (allowEnvironment ? process.env.PRISMA_URL?.trim() : undefined)
  if (value === undefined || value === '') return undefined
  return normalizePrismaUrl(value, allowRemote)
}

function normalizePrismaUrl(value: string, allowRemote: boolean): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new PrismaRuntimeError('prisma-url-invalid', `Invalid Prisma URL: ${value}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new PrismaRuntimeError('prisma-url-invalid', 'Prisma URL must use http or https.')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new PrismaRuntimeError('prisma-url-invalid', 'Prisma URL must not contain credentials.')
  }
  const host = parsed.hostname.toLowerCase()
  const loopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
  if (!allowRemote && !loopback) {
    throw new PrismaRuntimeError('prisma-url-invalid', 'Prisma URL must point at the loopback interface.')
  }
  return parsed.origin
}

function resolveRemoteCredentials(
  config: PrismaRuntimeConfig,
): { username?: string; password?: string } {
  const username = config.username?.trim() || process.env.PRISMA_REMOTE_USERNAME?.trim()
  const password = config.password ?? process.env.PRISMA_REMOTE_PASSWORD
  const hasUsername = username !== undefined && username !== ''
  const hasPassword = password !== undefined && password !== ''
  if (hasUsername && hasPassword) return { username, password }
  if (!hasUsername && !hasPassword) return {}
  throw new PrismaRuntimeError(
    'prisma-remote-credentials',
    'Remote Prisma credentials require both username and password.',
  )
}

function resolveRemoteProject(
  config: PrismaRuntimeConfig,
  workspace: string | undefined,
): { id?: string; name?: string } {
  const candidates: { id?: string; name?: string }[] = []
  if (workspace !== undefined) {
    const resolved = resolve(workspace)
    const resolvedKey = workspaceKey(resolved)
    for (const [key, project] of Object.entries(config.projects ?? {})) {
      if (workspaceKey(key) === resolvedKey || key === basename(resolved)) {
        candidates.push(project)
      }
    }
    const file = join(resolved, '.prisma', 'remote.json')
    if (existsSync(file)) {
      try {
        const value = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
        const id = typeof value.projectId === 'string'
          ? value.projectId
          : typeof value.project_id === 'string' ? value.project_id : undefined
        const name = typeof value.projectName === 'string'
          ? value.projectName
          : typeof value.project_name === 'string' ? value.project_name : undefined
        candidates.push({ ...(id === undefined ? {} : { id }), ...(name === undefined ? {} : { name }) })
      } catch {
        // A malformed remote.json falls through to explicit configuration.
      }
    }
  }
  candidates.push({
    ...(config.projectId === undefined ? {} : { id: config.projectId }),
    ...(config.projectName === undefined ? {} : { name: config.projectName }),
  })
  candidates.push({
    ...(process.env.PRISMA_REMOTE_PROJECT_ID === undefined
      ? {}
      : { id: process.env.PRISMA_REMOTE_PROJECT_ID }),
    ...(process.env.PRISMA_REMOTE_PROJECT_NAME === undefined
      ? {}
      : { name: process.env.PRISMA_REMOTE_PROJECT_NAME }),
  })
  for (const candidate of candidates) {
    const id = candidate.id?.trim()
    const name = candidate.name?.trim()
    if ((id !== undefined && id !== '') || (name !== undefined && name !== '')) {
      return {
        ...(id === undefined || id === '' ? {} : { id }),
        ...(name === undefined || name === '' ? {} : { name }),
      }
    }
  }
  return {}
}

function workspaceKey(value: string): string {
  const normalized = isAbsolute(value) ? resolve(value) : value
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function cookieToken(response: Response): string | undefined {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] }
  const values = headers.getSetCookie?.() ?? []
  const raw = response.headers.get('set-cookie')
  if (raw !== null) values.push(raw)
  for (const value of values) {
    const match = /(?:^|;\s*)prisma_session=([^;]+)/u.exec(value)
    if (match?.[1] !== undefined && match[1] !== '') {
      try {
        return decodeURIComponent(match[1])
      } catch {
        return match[1]
      }
    }
  }
  return undefined
}

function portFileUrl(published: PortFile): string | undefined {
  const candidate = published.url
    ?? (published.port === undefined
      ? undefined
      : `http://${published.host ?? '127.0.0.1'}:${String(published.port)}`)
  if (candidate === undefined) return undefined
  try {
    return normalizePrismaUrl(candidate, false)
  } catch {
    return undefined
  }
}

async function probeHealth(url: string): Promise<Health | undefined> {
  try {
    const response = await fetch(new URL('/api/auth/health', url), {
      cache: 'no-store',
      signal: AbortSignal.timeout(3_000),
    })
    if (!response.ok) return undefined
    const value = await response.json() as unknown
    if (typeof value !== 'object' || value === null) return undefined
    return value as Health
  } catch {
    return undefined
  }
}

async function waitForEmbeddedHealth(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const health = await probeHealth(url)
    if (health?.ok === true && health.embedded === true) return true
    await delay(POLL_MS)
  }
  return false
}

function readPortFile(path: string): PortFile | undefined {
  if (!existsSync(path)) return undefined
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as PortFile
    return typeof value === 'object' && value !== null ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * Candidate checkout directories, nearest ancestor first. The Desktop Host
 * runs with `dsh-desktop-next/` as its working directory, while a development
 * checkout usually sits beside the repository root (`<parent>/Prisma/prisma`),
 * so probing only the immediate parent misses the documented sibling layout.
 */
function checkoutCandidates(cwd: string): string[] {
  const candidates: string[] = []
  let directory = resolve(cwd)
  for (let depth = 0; depth < 8; depth += 1) {
    candidates.push(join(directory, 'Prisma', 'prisma'))
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
  }
  if (process.platform === 'win32') candidates.push(join('D:\\codex', 'Prisma', 'prisma'))
  return candidates
}

/**
 * Resolve the Prisma application checkout.
 * @param configured - Plugin configuration value, which takes precedence.
 * @param cwd - Directory the Host was started from.
 * @param env - Environment carrying `PRISMA_HOME`.
 * @returns The checkout containing `api/server.py`.
 */
export function resolvePrismaHome(
  configured: string | undefined,
  cwd = process.cwd(),
  env: NodeJS.ProcessEnv = process.env,
): string {
  const candidates = [configured, env.PRISMA_HOME, ...checkoutCandidates(cwd)]
  const failures: string[] = []
  for (const candidate of candidates) {
    if (candidate === undefined || candidate.trim() === '') continue
    const normalized = normalizeHome(resolve(candidate))
    if (existsSync(join(normalized, 'api', 'server.py'))) return normalized
    failures.push(normalized)
  }
  throw new PrismaRuntimeError(
    'prisma-home-missing',
    `Cannot find the Prisma checkout. Set PRISMA_HOME to the directory containing api/server.py. Tried: ${failures.join(', ')}`,
  )
}

function normalizeHome(path: string): string {
  if (existsSync(join(path, 'api', 'server.py'))) return path
  const nested = join(path, 'prisma')
  if (existsSync(join(nested, 'api', 'server.py'))) return nested
  return path
}

/**
 * Resolve the Prisma project root.
 *
 * In workspace mode the Agent's workspace is the project boundary, so every
 * Prisma file lives under `<workspace>/.prisma`. Without a workspace the Host
 * keeps the previous shared `<DSH home>/prisma` layout.
 */
export function resolveDataRoot(
  configured: string | undefined,
  home: string,
  workspace?: string,
): string {
  const normalizedWorkspace = resolveWorkspace(workspace)
  if (normalizedWorkspace !== undefined) return join(normalizedWorkspace, '.prisma')
  const fromEnv = process.env.PRISMA_DATA_ROOT?.trim()
  const base = configured?.trim()
    || (fromEnv === undefined || fromEnv === '' ? undefined : fromEnv)
    || join(nshHome(), 'prisma')
  const resolved = resolve(base)
  return resolved === home ? join(home, '.dsh-data') : resolved
}

/** Resolve the shared NSH Prisma root that holds the cross-workspace software library. */
export function resolveSharedRoot(configured?: string): string {
  const fromEnv = process.env.PRISMA_SHARED_ROOT?.trim()
  return resolve(
    configured?.trim()
    || (fromEnv === undefined || fromEnv === '' ? undefined : fromEnv)
    || join(nshHome(), 'prisma'),
  )
}

function nshHome(): string {
  const dshHome = process.env.DSH_HOME?.trim()
  return dshHome === undefined || dshHome === '' ? join(homedir(), '.nsh') : dshHome
}

function resolveWorkspace(workspace: string | undefined): string | undefined {
  const value = workspace?.trim()
  if (value === undefined || value === '') return undefined
  if (!isAbsolute(value)) {
    throw new PrismaRuntimeError(
      'prisma-workspace-invalid',
      `Prisma workspace must be an absolute path: ${value}`,
    )
  }
  const resolved = resolve(value)
  try {
    mkdirSync(resolved, { recursive: true })
    if (!statSync(resolved).isDirectory()) {
      throw new PrismaRuntimeError('prisma-workspace-invalid', `Prisma workspace is not a directory: ${resolved}`)
    }
  } catch (cause) {
    if (cause instanceof PrismaRuntimeError) throw cause
    throw new PrismaRuntimeError(
      'prisma-workspace-invalid',
      `Prisma workspace is not a usable directory: ${resolved}`,
    )
  }
  return resolved
}

function resolvePython(configured: string | undefined): PythonInvocation {
  const candidates: PythonInvocation[] = []
  if (configured !== undefined && configured.trim() !== '') {
    candidates.push({ command: configured.trim(), args: [], label: configured.trim() })
  }
  const envPython = process.env.PRISMA_PYTHON?.trim()
  if (envPython !== undefined && envPython !== '') {
    candidates.push({ command: envPython, args: [], label: envPython })
  }
  const localAppData = process.env.LOCALAPPDATA
  if (localAppData !== undefined) {
    const python312 = join(localAppData, 'Programs', 'Python', 'Python312', 'python.exe')
    if (existsSync(python312)) candidates.push({ command: python312, args: [], label: python312 })
  }
  if (process.platform === 'win32') {
    candidates.push({ command: 'py', args: ['-3.12'], label: 'py -3.12' })
    candidates.push({ command: 'python', args: [], label: 'python' })
  } else {
    candidates.push({ command: 'python3', args: [], label: 'python3' })
    candidates.push({ command: 'python', args: [], label: 'python' })
  }
  const failures: string[] = []
  for (const candidate of candidates) {
    const probe = spawnSync(
      candidate.command,
      [...candidate.args, '-c', 'import openpyxl, yaml'],
      { encoding: 'utf8', timeout: 20_000, windowsHide: true },
    )
    if (probe.status === 0) return candidate
    const reason = probe.error?.message ?? probe.stderr?.trim().split(/\r?\n/u).slice(-1)[0] ?? `exit ${String(probe.status)}`
    failures.push(`${candidate.label}: ${reason}`)
  }
  throw new PrismaRuntimeError(
    'prisma-python-missing',
    `Cannot find a Python that can import openpyxl and yaml. Set PRISMA_PYTHON. Tried: ${failures.join('; ')}`,
  )
}

function seedDirectory(source: string, destination: string): void {
  if (!existsSync(source)) return
  mkdirSync(destination, { recursive: true })
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name)
    const to = join(destination, entry.name)
    if (entry.isDirectory()) {
      seedDirectory(from, to)
    } else if (entry.isFile() && !existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true })
      writeFileSync(to, readFileSync(from))
    }
  }
}

function killTree(pid: number): void {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
    return
  }
  try {
    process.kill(-pid, 'SIGTERM')
  } catch {
    try {
      process.kill(pid, 'SIGTERM')
    } catch {
      // Already gone.
    }
  }
  setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }, 2_000).unref()
}

