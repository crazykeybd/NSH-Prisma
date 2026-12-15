/**
 * SSH tunnel for a remote Prisma server.
 *
 * Mirrors the standalone Prisma connector: password or private-key login,
 * SSH host-key pinning (trust on first use), loopback port forwarding and
 * automatic reconnection. The Host owns the tunnel for the lifetime of the
 * remote runtime; no external `ssh -L` process is required.
 */

import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { createServer, type Server as NetServer, type Socket } from 'node:net'
import { dirname } from 'node:path'
import { Client } from 'ssh2'

const DEFAULT_REMOTE_PORT = 18080
const RECONNECT_BASE_MS = 1_000
const RECONNECT_MAX_MS = 15_000

/** One SSH endpoint used to reach a remote Prisma service. */
export interface PrismaSshConfig {
  /** SSH server host name or IP address. */
  readonly host?: string
  /** SSH port; defaults to 22. */
  readonly port?: number
  /** SSH account name. */
  readonly username?: string
  /** SSH password; prefer PRISMA_SSH_PASSWORD. */
  readonly password?: string
  /** Private-key path; takes precedence over password when present. */
  readonly privateKeyPath?: string
  /** Inline private key (PEM/OpenSSH) instead of privateKeyPath. */
  readonly privateKey?: string
  /** Private-key passphrase, if any. */
  readonly passphrase?: string
  /** Loopback host on the server that runs Prisma; defaults to 127.0.0.1. */
  readonly remoteHost?: string
  /** Prisma port on the server; defaults to 18080. */
  readonly remotePort?: number
  /** Local loopback port; 0 (default) lets the OS choose. */
  readonly localPort?: number
  /** Pinned `SHA256:...` host-key fingerprint; otherwise the first key is trusted. */
  readonly hostKeyFingerprint?: string
  /** Reconnect automatically after a dropped SSH connection; defaults to true. */
  readonly autoReconnect?: boolean
}

/** Validated SSH configuration with every default applied. */
export interface ResolvedSshConfig {
  readonly host: string
  readonly port: number
  readonly username: string
  readonly password?: string
  readonly privateKeyPath?: string
  readonly privateKey?: string
  readonly passphrase?: string
  readonly remoteHost: string
  readonly remotePort: number
  readonly localPort: number
  readonly hostKeyFingerprint?: string
  readonly autoReconnect: boolean
}

/** A structured tunnel failure the runtime can surface unchanged. */
export class SshTunnelError extends Error {
  constructor(readonly code: string, message: string) {
    super(message)
    this.name = 'SshTunnelError'
  }
}

export interface SshTunnelOptions {
  /** JSON file that remembers trusted host keys per `host:port`. */
  readonly knownHostsFile: string
  readonly onLog?: (message: string) => void
  readonly onStateChange?: (state: 'connected' | 'disconnected', detail?: string) => void
}

function text(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed === undefined || trimmed === '' ? undefined : trimmed
}

function portNumber(value: number | string | undefined, fallback: number, allowZero: boolean): number {
  if (value === undefined || value === '') return fallback
  const parsed = Number(value)
  if (!Number.isInteger(parsed)) throw new SshTunnelError('ssh-port-invalid', 'SSH port must be an integer.')
  const minimum = allowZero ? 0 : 1
  if (parsed < minimum || parsed > 65_535) {
    throw new SshTunnelError('ssh-port-invalid', `SSH port must be between ${minimum} and 65535.`)
  }
  return parsed
}

function hostValue(name: 'host' | 'username', value: string | undefined): string {
  const trimmed = text(value)
  if (trimmed === undefined) throw new SshTunnelError(`ssh-${name}-missing`, `SSH ${name} is required.`)
  if (trimmed.length > 255 || /[\s\u0000-\u001f]/u.test(trimmed)) {
    throw new SshTunnelError(`ssh-${name}-invalid`, `SSH ${name} is invalid: ${trimmed}`)
  }
  return trimmed
}

/** Merge environment overrides and validate one SSH configuration. */
export function resolveSshConfig(input: PrismaSshConfig = {}): ResolvedSshConfig {
  const env = process.env
  const host = hostValue('host', text(input.host) ?? text(env.PRISMA_SSH_HOST))
  const username = hostValue('username', text(input.username) ?? text(env.PRISMA_SSH_USERNAME))
  const password = input.password !== undefined && input.password !== ''
    ? input.password
    : text(env.PRISMA_SSH_PASSWORD)
  const privateKeyPath = text(input.privateKeyPath) ?? text(env.PRISMA_SSH_PRIVATE_KEY_PATH)
  const privateKey = input.privateKey ?? text(env.PRISMA_SSH_PRIVATE_KEY)
  const passphrase = input.passphrase ?? text(env.PRISMA_SSH_PASSPHRASE)
  if (text(password) === undefined && privateKeyPath === undefined && privateKey === undefined) {
    throw new SshTunnelError(
      'ssh-credentials-missing',
      'SSH requires a password (PRISMA_SSH_PASSWORD) or a private key (PRISMA_SSH_PRIVATE_KEY_PATH).',
    )
  }
  const hostKeyFingerprint = normalizeFingerprint(input.hostKeyFingerprint)
  return {
    host,
    port: portNumber(input.port ?? env.PRISMA_SSH_PORT, 22, false),
    username,
    ...(password === undefined ? {} : { password }),
    ...(privateKeyPath === undefined ? {} : { privateKeyPath }),
    ...(privateKey === undefined ? {} : { privateKey }),
    ...(passphrase === undefined ? {} : { passphrase }),
    remoteHost: text(input.remoteHost) ?? '127.0.0.1',
    remotePort: portNumber(input.remotePort, DEFAULT_REMOTE_PORT, false),
    localPort: portNumber(input.localPort, 0, true),
    ...(hostKeyFingerprint === undefined ? {} : { hostKeyFingerprint }),
    autoReconnect: input.autoReconnect !== false,
  }
}

/** True when the config or environment names an SSH endpoint. */
export function sshConfigured(input?: PrismaSshConfig): boolean {
  return text(input?.host) !== undefined || text(process.env.PRISMA_SSH_HOST) !== undefined
}

/** `SHA256:...` fingerprint of one SSH host key blob. */
export function sshHostKeyFingerprint(key: Buffer | string): string {
  const digest = createHash('sha256').update(key).digest('base64').replace(/=+$/u, '')
  return `SHA256:${digest}`
}

/** Accept `SHA256:...`, `SHA256/...` or a bare base64 digest. */
export function normalizeFingerprint(value: string | undefined): string | undefined {
  const trimmed = text(value)
  if (trimmed === undefined) return undefined
  const body = trimmed.replace(/^SHA256[:/]/iu, '').replace(/=+$/u, '')
  return body === '' ? undefined : `SHA256:${body}`
}

/** Persisted trust-on-first-use host keys, keyed by `host:port`. */
export class SshKnownHosts {
  constructor(readonly file: string) {}

  private read(): Record<string, string> {
    try {
      const parsed = JSON.parse(readFileSync(this.file, 'utf8')) as unknown
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
      const result: Record<string, string> = {}
      for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
        const fingerprint = normalizeFingerprint(typeof value === 'string' ? value : undefined)
        if (fingerprint !== undefined) result[key] = fingerprint
      }
      return result
    } catch {
      return {}
    }
  }

  get(host: string, port: number): string | undefined {
    return normalizeFingerprint(this.read()[`${host.toLowerCase()}:${port}`])
  }

  set(host: string, port: number, fingerprint: string): void {
    const entries = this.read()
    entries[`${host.toLowerCase()}:${port}`] = normalizeFingerprint(fingerprint) ?? fingerprint
    mkdirSync(dirname(this.file), { recursive: true })
    const temporary = `${this.file}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, this.file)
  }
}

function describeSshError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const lower = message.toLowerCase()
  if (lower.includes('all configured authentication methods failed')) {
    return 'SSH authentication failed; check the account, password or private key.'
  }
  if (lower.includes('host verification failed')) {
    return 'SSH host key verification failed; the server fingerprint changed.'
  }
  if (lower.includes('timed out') || lower.includes('timeout')) {
    return 'SSH connection timed out; check the host, port and network.'
  }
  if (lower.includes('administratively prohibited') || lower.includes('open failed')) {
    return 'The SSH server refused port forwarding; enable AllowTcpForwarding.'
  }
  if (lower.includes('enotfound') || lower.includes('getaddrinfo')) {
    return 'SSH host could not be resolved.'
  }
  if (lower.includes('econnrefused')) {
    return 'The SSH server refused the connection; check sshd and the port.'
  }
  return message
}

/**
 * One loopback HTTP forwarder backed by an ssh2 client.
 *
 * `start()` resolves once the SSH login succeeds and the local listener is
 * ready. Dropped connections reconnect in the background while the tunnel is
 * active and `autoReconnect` is enabled.
 */
export class SshTunnel {
  private readonly config: ResolvedSshConfig
  private readonly knownHosts: SshKnownHosts
  private client: Client | undefined
  private server: NetServer | undefined
  private readonly sockets = new Set<Socket>()
  private active = false
  private ready = false
  private localPort = 0
  private attempts = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined
  private fingerprint: string | undefined

  constructor(config: PrismaSshConfig, private readonly options: SshTunnelOptions) {
    this.config = resolveSshConfig(config)
    this.knownHosts = new SshKnownHosts(options.knownHostsFile)
    this.fingerprint = normalizeFingerprint(this.config.hostKeyFingerprint)
      ?? this.knownHosts.get(this.config.host, this.config.port)
  }

  get url(): string {
    return `http://127.0.0.1:${this.localPort}`
  }

  get listeningPort(): number {
    return this.localPort
  }

  async start(): Promise<string> {
    if (this.ready && this.localPort !== 0) return this.url
    this.active = true
    try {
      await this.connectOnce()
      await this.ensureServer()
      this.options.onStateChange?.('connected')
      return this.url
    } catch (cause) {
      this.stop()
      throw cause instanceof SshTunnelError
        ? cause
        : new SshTunnelError('ssh-connect-failed', describeSshError(cause))
    }
  }

  stop(): void {
    this.active = false
    this.ready = false
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = undefined
    }
    this.destroySockets()
    const client = this.client
    this.client = undefined
    try {
      client?.end()
    } catch {
      // Best-effort shutdown.
    }
    const server = this.server
    this.server = undefined
    try {
      server?.close()
    } catch {
      // Best-effort shutdown.
    }
    this.localPort = 0
  }

  private log(message: string): void {
    this.options.onLog?.(message)
  }

  private destroySockets(): void {
    for (const socket of this.sockets) {
      try {
        socket.destroy()
      } catch {
        // Best-effort shutdown.
      }
    }
    this.sockets.clear()
  }

  private authOptions(): Record<string, unknown> {
    const config = this.config
    let privateKey: string | Buffer | undefined = config.privateKey
    if (privateKey === undefined && config.privateKeyPath !== undefined) {
      try {
        privateKey = readFileSync(config.privateKeyPath)
      } catch (cause) {
        throw new SshTunnelError(
          'ssh-private-key-unreadable',
          `Cannot read SSH private key ${config.privateKeyPath}: ${cause instanceof Error ? cause.message : String(cause)}`,
        )
      }
    }
    if (privateKey !== undefined) {
      return {
        privateKey,
        ...(config.passphrase === undefined ? {} : { passphrase: config.passphrase }),
      }
    }
    return {
      password: config.password,
      tryKeyboard: true,
    }
  }

  private async connectOnce(): Promise<void> {
    const config = this.config
    const expected = this.fingerprint
    let actual = ''
    let mismatched = false
    const client = new Client()
    await new Promise<void>((resolvePromise, rejectPromise) => {
      let settled = false
      const fail = (cause: unknown): void => {
        if (settled) return
        settled = true
        try {
          client.end()
        } catch {
          // Best-effort shutdown.
        }
        if (mismatched) {
          rejectPromise(new SshTunnelError(
            'ssh-host-key-changed',
            `SSH host key changed for ${config.host}:${config.port} (expected ${expected ?? '(none)'}, got ${actual}).`,
          ))
          return
        }
        rejectPromise(new SshTunnelError('ssh-connect-failed', describeSshError(cause)))
      }
      client.once('ready', () => {
        if (settled) return
        settled = true
        resolvePromise()
      })
      client.once('error', (cause: Error) => fail(cause))
      client.once('close', () => fail(new Error('SSH connection closed')))
      client.on('keyboard-interactive', (_name, _instructions, _language, prompts, done) => {
        done(prompts.map(() => config.password ?? ''))
      })
      if (config.password !== undefined) this.log(`logging in to ${config.username}@${config.host}:${config.port}`)
      try {
        client.connect({
          host: config.host,
          port: config.port,
          username: config.username,
          readyTimeout: 20_000,
          keepaliveInterval: 15_000,
          keepaliveCountMax: 4,
          hostVerifier: (key: Buffer) => {
            actual = sshHostKeyFingerprint(key)
            if (expected !== undefined && actual !== expected) {
              mismatched = true
              return false
            }
            return true
          },
          ...this.authOptions(),
        } as Parameters<Client['connect']>[0])
      } catch (cause) {
        fail(cause)
      }
    })
    this.client = client
    this.ready = true
    this.attempts = 0
    if (expected === undefined) {
      this.fingerprint = actual
      this.knownHosts.set(config.host, config.port, actual)
      this.log(`trusted new SSH host key ${actual}`)
    }
    this.log('SSH tunnel connected')
    client.on('error', (cause: Error) => {
      if (this.ready) this.log(`SSH error: ${describeSshError(cause)}`)
    })
    client.on('close', () => this.handleClose(client))
  }

  private handleClose(client: Client): void {
    if (this.client !== client) return
    this.client = undefined
    const wasReady = this.ready
    this.ready = false
    this.destroySockets()
    if (wasReady && this.active) {
      this.log('SSH connection closed')
      this.options.onStateChange?.('disconnected')
    }
    if (this.active) this.scheduleReconnect()
  }

  private scheduleReconnect(): void {
    if (!this.config.autoReconnect || this.reconnectTimer !== undefined) return
    const delay = Math.min(RECONNECT_BASE_MS * 2 ** this.attempts, RECONNECT_MAX_MS)
    this.attempts += 1
    this.log(`reconnecting SSH in ${delay} ms`)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined
      void this.retry()
    }, delay)
  }

  private async retry(): Promise<void> {
    if (!this.active) return
    try {
      await this.connectOnce()
      await this.ensureServer()
      this.options.onStateChange?.('connected')
      this.log('SSH tunnel re-established')
    } catch (cause) {
      this.log(`SSH reconnect failed: ${cause instanceof Error ? cause.message : String(cause)}`)
      this.scheduleReconnect()
    }
  }

  private async ensureServer(): Promise<void> {
    if (this.server?.listening === true) {
      const address = this.server.address()
      if (address !== null && typeof address === 'object') this.localPort = address.port
      return
    }
    const server = createServer((socket) => this.forward(socket))
    server.on('error', (cause: Error) => this.log(`local listener error: ${cause.message}`))
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const onError = (cause: Error): void => {
        server.removeListener('listening', onListening)
        rejectPromise(new SshTunnelError('ssh-local-listen-failed', cause.message))
      }
      const onListening = (): void => {
        server.removeListener('error', onError)
        resolvePromise()
      }
      server.once('error', onError)
      server.once('listening', onListening)
      server.listen(this.config.localPort, '127.0.0.1')
    })
    const address = server.address()
    this.localPort = address !== null && typeof address === 'object' ? address.port : 0
    this.server = server
    this.log(`local forward listening on 127.0.0.1:${this.localPort}`)
  }

  private forward(socket: Socket): void {
    this.sockets.add(socket)
    const cleanup = (): void => {
      this.sockets.delete(socket)
    }
    socket.once('close', cleanup)
    socket.once('error', cleanup)
    const client = this.client
    if (!this.ready || client === undefined) {
      socket.destroy()
      return
    }
    const sourcePort = socket.localPort ?? 0
    client.forwardOut(
      '127.0.0.1',
      sourcePort,
      this.config.remoteHost,
      this.config.remotePort,
      (cause: Error | undefined, stream) => {
        if (cause !== undefined) {
          this.log(`port forwarding failed: ${describeSshError(cause)}`)
          socket.destroy()
          return
        }
        stream.on('error', () => socket.destroy())
        socket.on('error', () => stream.destroy())
        socket.pipe(stream).pipe(socket)
        stream.once('close', () => socket.destroy())
      },
    )
  }
}
