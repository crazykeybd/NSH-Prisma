/** Observable launch state shared by the sidebar entry and its session observer. */

import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PrismaRuntimeStatus, PrismaSshSettings } from '../api-types.js'

export interface LauncherState {
  readonly status: PrismaRuntimeStatus
  /** True while the on-screen Session runs the `prisma` preset. */
  readonly active: boolean
  readonly url?: string | undefined
  /** Agent workspace the URL belongs to; a different workspace needs its own runtime. */
  readonly workspace?: string | undefined
  /** True when the runtime is attached to a remote multiuser Prisma server. */
  readonly remote?: boolean | undefined
  /** Active project configured for this remote workspace. */
  readonly projectId?: string | undefined
  /** True while the SSH connection dialog is open. */
  readonly sshOpen?: boolean | undefined
  /** Current non-secret SSH settings shown in the dialog. */
  readonly sshSettings?: PrismaSshSettings | undefined
  /** True while the dialog is validating or opening a tunnel. */
  readonly sshBusy?: boolean | undefined
  /** Dialog-local failure text. */
  readonly sshError?: string | undefined
  readonly error?: string | undefined
}

export type LauncherStore = SnapshotStore<LauncherState>

export function createLauncherStore(): LauncherStore {
  return createSnapshotStore<LauncherState>({ status: 'stopped', active: false })
}

export function patchLauncher(store: LauncherStore, patch: Partial<LauncherState>): void {
  store.set({ ...store.getSnapshot(), ...patch })
}
