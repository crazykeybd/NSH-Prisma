/** Host plugin: owns the managed Prisma server and its Desktop routes. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-host-webserver'
import { registerPrismaRoutes } from './host/routes.js'
import type { PrismaSshConfig } from './ssh-tunnel.js'

export const name = 'prisma'
export const inject = ['webServer']

/** Optional deployment overrides carried by the Cordis row. */
export interface Config {
  /** Prisma application checkout. */
  home?: string
  /** Python executable with Prisma's dependencies. */
  python?: string
  /** Writable user-data root. */
  dataRoot?: string
  /** Shared Prisma root holding the software library used by every workspace. */
  sharedRoot?: string
  /** Attach to a remote Prisma server instead of spawning a local one. */
  remote?: boolean
  /** Remote Prisma base URL, normally an SSH-forwarded loopback URL. */
  url?: string
  /** Remote Prisma username; keep the password in the environment. */
  username?: string
  /** Remote Prisma password; prefer PRISMA_REMOTE_PASSWORD. */
  password?: string
  /** Project id to activate in remote mode. */
  projectId?: string
  /** Project name to resolve in remote mode. */
  projectName?: string
  /** Per-workspace remote project mapping. */
  projects?: Readonly<Record<string, {
    id?: string
    name?: string
  }>>
  /**
   * SSH endpoint for the remote Prisma service. The Host opens the tunnel
   * itself; `remote` defaults to on when this is set.
   */
  ssh?: PrismaSshConfig
}

/**
 * Start the integration's Host face.
 * @param ctx - Host context.
 * @param config - optional path overrides.
 */
export function apply(ctx: Context, config: Config = {}): void {
  ctx.effect(
    () => registerPrismaRoutes(ctx, config),
    'prisma: managed runtime routes',
  )
}

export {
  prismaRoutes,
  ROUTE_SSH,
  ROUTE_SSH_DISCONNECT,
  ROUTE_SSH_FORGET,
  ROUTE_START,
  ROUTE_STATE,
  ROUTE_STOP,
} from './host/routes.js'
export type { SshProfile } from './host/ssh-store.js'
export {
  PrismaRuntimeError,
  prismaRuntime,
  releasePrismaRuntime,
  stopAllPrismaRuntimes,
} from './runtime.js'
export type { PrismaRuntimeConfig } from './runtime.js'
export type * from './api-types.js'
