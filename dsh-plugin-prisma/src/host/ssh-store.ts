/**
 * Durable SSH profiles for the connection dialog, kept in the local credential
 * store so passwords and inline private keys never appear in settings files or
 * logs. Profiles are addressed by the same runtime key the routes use, which is
 * the (lower-cased on Windows) Agent workspace path; an empty key is the
 * workspace-less runtime.
 */

import type { PrismaSshConfig } from '../ssh-tunnel.js'

/** One persisted SSH profile plus the Prisma sign-in it belongs to. */
export interface SshProfile {
  readonly ssh: PrismaSshConfig
  readonly username?: string
  readonly password?: string
  readonly projectId: string
  readonly projectName: string
  readonly updatedAt?: string
}

/** The record payload; `version` lets a future change migrate old entries. */
interface ProfileDocument {
  readonly version: 1
  readonly profiles: Readonly<Record<string, unknown>>
}

/** The subset of one stored credential record this module reads and writes. */
export interface SshCredentialRecord {
  readonly kind: string
  readonly payload?: unknown
}

/**
 * Structural view of `ctx.credentials`. The real service brands its record
 * keys, but at runtime a key is the plain `<scope>/<id>` string, so this
 * interface lets the store stay testable without importing the service.
 */
export interface SshCredentialStore {
  readRecord(key: string): Promise<SshCredentialRecord | undefined>
  modifyRecord(
    key: string,
    mutate: (current: SshCredentialRecord | undefined) => Promise<SshCredentialRecord | undefined>,
  ): Promise<SshCredentialRecord | undefined>
}

export const SSH_PROFILE_RECORD = 'prisma/ssh-profiles'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function text(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

function secret(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function port(value: unknown, allowZero: boolean): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined
  const minimum = allowZero ? 0 : 1
  return value >= minimum && value <= 65_535 ? value : undefined
}

function sanitizeSsh(value: unknown): PrismaSshConfig | undefined {
  if (!isRecord(value)) return undefined
  const host = text(value.host)
  const username = text(value.username)
  if (host === undefined || username === undefined) return undefined
  const password = secret(value.password)
  const privateKey = secret(value.privateKey)
  const privateKeyPath = text(value.privateKeyPath)
  const passphrase = secret(value.passphrase)
  const remoteHost = text(value.remoteHost)
  const sshPort = port(value.port, false)
  const remotePort = port(value.remotePort, false)
  const localPort = port(value.localPort, true)
  const hostKeyFingerprint = text(value.hostKeyFingerprint)
  return {
    host,
    username,
    ...(sshPort === undefined ? {} : { port: sshPort }),
    ...(password === undefined ? {} : { password }),
    ...(privateKey === undefined ? {} : { privateKey }),
    ...(privateKeyPath === undefined ? {} : { privateKeyPath }),
    ...(passphrase === undefined ? {} : { passphrase }),
    ...(remoteHost === undefined ? {} : { remoteHost }),
    ...(remotePort === undefined ? {} : { remotePort }),
    ...(localPort === undefined ? {} : { localPort }),
    ...(hostKeyFingerprint === undefined ? {} : { hostKeyFingerprint }),
    ...(typeof value.autoReconnect === 'boolean' ? { autoReconnect: value.autoReconnect } : {}),
  }
}

function sanitizeProfile(value: unknown): SshProfile | undefined {
  if (!isRecord(value)) return undefined
  const ssh = sanitizeSsh(value.ssh)
  if (ssh === undefined) return undefined
  const username = text(value.username)
  const password = secret(value.password)
  const updatedAt = text(value.updatedAt)
  return {
    ssh,
    ...(username === undefined ? {} : { username }),
    ...(password === undefined ? {} : { password }),
    projectId: text(value.projectId) ?? '',
    projectName: text(value.projectName) ?? '',
    ...(updatedAt === undefined ? {} : { updatedAt }),
  }
}

/** Read every valid profile out of a stored record payload, ignoring damage. */
export function readSshProfiles(payload: unknown): Map<string, SshProfile> {
  const profiles = new Map<string, SshProfile>()
  if (!isRecord(payload) || payload.version !== 1 || !isRecord(payload.profiles)) {
    return profiles
  }
  for (const [key, value] of Object.entries(payload.profiles)) {
    const profile = sanitizeProfile(value)
    if (profile !== undefined) profiles.set(key, profile)
  }
  return profiles
}

function document(profiles: ReadonlyMap<string, SshProfile>): ProfileDocument {
  return { version: 1, profiles: Object.fromEntries(profiles) }
}

/** Credential-backed profile store; failures are reported, never thrown. */
export class SshProfileStore {
  readonly #credentials: () => SshCredentialStore | undefined
  readonly #warn: (message: string) => void

  /**
   * @param credentials - resolves the Host credentials service on every access,
   * because the service may mount after this plugin.
   * @param warn - diagnostic sink; must not receive secret values.
   */
  constructor(
    credentials: () => SshCredentialStore | undefined,
    warn: (message: string) => void = () => {},
  ) {
    this.#credentials = credentials
    this.#warn = warn
  }

  /** Every stored profile, or an empty map when storage is unavailable. */
  async load(): Promise<Map<string, SshProfile>> {
    const store = this.#credentials()
    if (store === undefined) {
      this.#warn('SSH profiles are unavailable: the credentials service is not mounted.')
      return new Map()
    }
    try {
      const record = await store.readRecord(SSH_PROFILE_RECORD)
      if (record === undefined) return new Map()
      return readSshProfiles(record.payload)
    } catch (cause) {
      this.#warn(`SSH profiles could not be read: ${cause instanceof Error ? cause.message : String(cause)}`)
      return new Map()
    }
  }

  /** Insert or replace one profile; returns whether the write committed. */
  async save(key: string, profile: SshProfile): Promise<boolean> {
    const store = this.#credentials()
    if (store === undefined) {
      this.#warn('SSH profile was not saved: the credentials service is not mounted.')
      return false
    }
    const sanitized = sanitizeProfile({
      ...profile,
      updatedAt: new Date().toISOString(),
    })
    if (sanitized === undefined) {
      this.#warn('SSH profile was not saved: the profile is incomplete.')
      return false
    }
    try {
      await store.modifyRecord(SSH_PROFILE_RECORD, async (current) => {
        const profiles = readSshProfiles(current?.payload)
        profiles.set(key, sanitized)
        return { kind: 'grant', payload: document(profiles) }
      })
      return true
    } catch (cause) {
      this.#warn(`SSH profile could not be saved: ${cause instanceof Error ? cause.message : String(cause)}`)
      return false
    }
  }

  /** Remove one profile; returns whether the removal committed. */
  async remove(key: string): Promise<boolean> {
    const store = this.#credentials()
    if (store === undefined) {
      this.#warn('SSH profile was not removed: the credentials service is not mounted.')
      return false
    }
    try {
      await store.modifyRecord(SSH_PROFILE_RECORD, async (current) => {
        const profiles = readSshProfiles(current?.payload)
        if (!profiles.delete(key)) return undefined
        return { kind: 'grant', payload: document(profiles) }
      })
      return true
    } catch (cause) {
      this.#warn(`SSH profile could not be removed: ${cause instanceof Error ? cause.message : String(cause)}`)
      return false
    }
  }
}
