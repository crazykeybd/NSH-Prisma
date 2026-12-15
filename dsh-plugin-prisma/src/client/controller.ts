/** Controller behind the sidebar entry: runtime lifecycle, DSH Session and right-column mirror. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { TabId } from '@deepseek-ai/dsh-client-ui-dockkit/client'
import type { PrismaSshConnectRequest } from '../api-types.js'
import {
  connectPrismaSsh,
  disconnectPrismaSsh,
  forgetPrismaSsh,
  readPrismaRuntime,
  readPrismaSsh,
  startPrismaRuntime,
} from './api.js'
import { patchLauncher, type LauncherStore } from './store.js'

const PRESET = 'prisma'
const BROWSER_KIND = 'browser'
const WORKSPACE_REQUIRED = 'workspaceRequired'

interface SidebarTabInventory {
  readonly sessionId: SessionId
  readonly tabId: TabId
  readonly kind: string
}

interface SidebarTabClose {
  closeIn(sessionId: SessionId, tabId: TabId): void
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

/** The launcher's imperative face, injected into the sidebar component. */
export interface PrismaLauncherController {
  readonly launcher: LauncherStore
  openWorkspace(): void
  toggleRight(): void
  openSsh(): void
  closeSsh(): void
  connectSsh(request: PrismaSshConnectRequest): Promise<void>
  disconnectSsh(): Promise<void>
  forgetSsh(): Promise<void>
  dispose(): void
}

export function createPrismaLauncherController(ctx: Context, launcher: LauncherStore): PrismaLauncherController {
  let opening = false
  let autoSession: SessionId | undefined
  let autoWorkspace: string | undefined
  let disposed = false

  const presetOf = (id: SessionId): string | undefined =>
    ctx.sessions.list.getSnapshot().byId[id]?.projectionValues?.agentPreset ?? undefined

  const isPrisma = (id: SessionId | undefined): id is SessionId =>
    id !== undefined && presetOf(id) === PRESET

  /**
   * A Session's current workspace. The projected `workingDirectory` follows
   * Host workspace changes; the header cwd is the original project.
   */
  const workspaceOf = (id: SessionId | undefined): string | undefined => {
    if (id === undefined) return undefined
    const snapshot = ctx.sessions.list.getSnapshot()
    const row = snapshot.byId[id]
    const projectedDirectory = (snapshot.projectionsBySession?.[id] as
      | { readonly values?: Readonly<Record<string, unknown>> }
      | undefined)?.values?.workingDirectory
    const projected = projectedDirectory
      ?? (row?.projectionValues as Readonly<Record<string, unknown>> | undefined)?.workingDirectory
    return typeof projected === 'string' && projected !== '' ? projected : row?.cwd
  }

  const browserUrl = (url: string): string => {
    const target = new URL(url)
    target.searchParams.set('embed', 'dsh')
    return target.toString()
  }

  const browserTabs = (sessionId: SessionId): readonly SidebarTabInventory[] =>
    ctx.sidebarRight.openTabs.getSnapshot()
      .filter(tab => tab.sessionId === sessionId && tab.kind === BROWSER_KIND)

  /** Replace a previous run's browser tabs (their Prisma port is no longer live). */
  function closePreviousTabs(sessionId: SessionId, before: ReadonlySet<TabId>): void {
    const closeIn = (ctx.sidebarRight as unknown as Partial<SidebarTabClose>).closeIn
    if (closeIn === undefined) return
    for (const tab of browserTabs(sessionId)) {
      if (before.has(tab.tabId)) {
        try {
          closeIn.call(ctx.sidebarRight, sessionId, tab.tabId)
        } catch {
          // A tab whose store was not adopted yet is already gone from this session.
        }
      }
    }
  }

  async function openSurface(url: string, sessionId: SessionId): Promise<void> {
    const target = browserUrl(url)
    for (let attempt = 0; attempt < 10; attempt += 1) {
      if (disposed) return
      const before = new Set(browserTabs(sessionId).map(tab => tab.tabId))
      try {
        ctx.sidebarRight.openTab(BROWSER_KIND, { params: { url: target } })
        closePreviousTabs(sessionId, before)
        patchLauncher(launcher, { error: undefined })
        return
      } catch {
        await delay(120)
      }
    }
    patchLauncher(launcher, { error: 'browserUnavailable' })
  }

  async function ensureReady(workspace: string): Promise<string> {
    const state = await startPrismaRuntime(workspace)
    patchLauncher(launcher, {
      status: state.status,
      workspace,
      ...(state.url === undefined ? {} : { url: state.url }),
      ...(state.remote === true ? { remote: true } : { remote: false }),
      ...(state.projectId === undefined ? { projectId: undefined } : { projectId: state.projectId }),
      ...(state.error === undefined ? {} : { error: state.error.message }),
    })
    if (state.status !== 'ready' || state.url === undefined) {
      throw new Error(state.error?.message ?? 'Prisma did not become ready.')
    }
    return state.url
  }

  function pickSession(): SessionId | undefined {
    const snapshot = ctx.sessions.list.getSnapshot()
    const mounted = ctx.sidebarRight.mounted.getSnapshot()
    if (isPrisma(mounted)) return mounted
    const workspace = workspaceOf(mounted)
    if (workspace === undefined) return undefined
    const candidates = snapshot.ids.filter(id => presetOf(id) === PRESET && workspaceOf(id) === workspace)
    if (candidates.length === 0) return undefined
    return candidates
      .sort((left, right) => (snapshot.byId[right]?.updatedAt ?? 0) - (snapshot.byId[left]?.updatedAt ?? 0))[0]
  }

  async function focusSession(): Promise<SessionId> {
    const existing = pickSession()
    if (existing !== undefined) {
      ctx.uiWorkspace.openSession(existing)
      return existing
    }
    const cwd = workspaceOf(ctx.sidebarRight.mounted.getSnapshot())
    if (cwd === undefined) throw new Error(WORKSPACE_REQUIRED)
    const created = await ctx.sessions.create({
      agentPreset: PRESET,
      cwd,
    })
    ctx.uiWorkspace.openSession(created)
    return created
  }

  async function openWorkspace(): Promise<void> {
    if (opening || disposed) return
    opening = true
    patchLauncher(launcher, { status: 'starting', error: undefined })
    try {
      const session = await focusSession()
      const workspace = workspaceOf(session)
      if (workspace === undefined) throw new Error(WORKSPACE_REQUIRED)
      const url = await ensureReady(workspace)
      autoSession = session
      autoWorkspace = workspace
      await delay(60)
      await openSurface(url, session)
      patchLauncher(launcher, { status: 'ready', active: true, url, workspace })
    } catch (cause) {
      patchLauncher(launcher, {
        status: 'failed',
        remote: false,
        projectId: undefined,
        error: cause instanceof Error ? cause.message : String(cause),
      })
    } finally {
      opening = false
    }
  }

  function toggleRight(): void {
    if (ctx.sidebarRight.isExpanded()) {
      ctx.sidebarRight.toggleExpanded()
      return
    }
    const state = launcher.getSnapshot()
    const mounted = ctx.sidebarRight.mounted.getSnapshot()
    const workspace = workspaceOf(mounted)
    if (
      state.status === 'ready'
      && state.url !== undefined
      && state.workspace !== undefined
      && state.workspace === workspace
      && mounted !== undefined
    ) {
      void openSurface(state.url, mounted)
      return
    }
    void openWorkspace()
  }

  function openSsh(): void {
    const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot())
    patchLauncher(launcher, {
      sshOpen: true,
      sshBusy: false,
      sshError: undefined,
      ...(workspace === undefined ? {} : { workspace }),
    })
    void readPrismaSsh(workspace).then(settings => {
      if (disposed) return
      patchLauncher(launcher, { sshSettings: settings })
    }).catch(cause => {
      if (disposed) return
      patchLauncher(launcher, {
        sshError: cause instanceof Error ? cause.message : String(cause),
      })
    })
  }

  function closeSsh(): void {
    patchLauncher(launcher, { sshOpen: false, sshBusy: false, sshError: undefined })
  }

  async function connectSsh(request: PrismaSshConnectRequest): Promise<void> {
    const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot())
    if (workspace === undefined) {
      patchLauncher(launcher, { sshError: WORKSPACE_REQUIRED })
      return
    }
    patchLauncher(launcher, { sshBusy: true, sshError: undefined })
    try {
      const state = await connectPrismaSsh(workspace, request)
      patchLauncher(launcher, {
        status: state.status,
        workspace,
        ...(state.url === undefined ? {} : { url: state.url }),
        ...(state.remote === true ? { remote: true } : { remote: false }),
        ...(state.projectId === undefined ? {} : { projectId: state.projectId }),
        ...(state.error === undefined ? {} : { error: state.error.message }),
      })
      if (state.status !== 'ready') {
        throw new Error(state.error?.message ?? 'SSH tunnel did not become ready.')
      }
      await openWorkspace()
      const opened = launcher.getSnapshot()
      if (opened.status !== 'ready') {
        throw new Error(opened.error ?? 'Prisma did not become ready.')
      }
      patchLauncher(launcher, { sshOpen: false, sshBusy: false, sshError: undefined })
    } catch (cause) {
      patchLauncher(launcher, {
        sshBusy: false,
        sshError: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  async function disconnectSsh(): Promise<void> {
    const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot())
    patchLauncher(launcher, { sshBusy: true, sshError: undefined })
    try {
      const state = await disconnectPrismaSsh(workspace)
      const settings = await readPrismaSsh(workspace).catch(() => ({
        configured: false,
        source: 'none' as const,
        authMethod: 'password' as const,
        hasPassword: false,
        hasPrivateKey: false,
        hasPassphrase: false,
        hasPrismaPassword: false,
      }))
      patchLauncher(launcher, {
        status: state.status,
        url: undefined,
        remote: false,
        projectId: undefined,
        sshBusy: false,
        sshSettings: settings,
      })
    } catch (cause) {
      patchLauncher(launcher, {
        sshBusy: false,
        sshError: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  async function forgetSsh(): Promise<void> {
    const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot())
    patchLauncher(launcher, { sshBusy: true, sshError: undefined })
    try {
      const state = await forgetPrismaSsh(workspace)
      patchLauncher(launcher, {
        status: state.status,
        url: undefined,
        remote: false,
        projectId: undefined,
        sshBusy: false,
        sshSettings: {
          configured: false,
          source: 'none',
          authMethod: 'password',
          hasPassword: false,
          hasPrivateKey: false,
          hasPassphrase: false,
          hasPrismaPassword: false,
        },
      })
    } catch (cause) {
      patchLauncher(launcher, {
        sshBusy: false,
        sshError: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  function syncSession(): void {
    if (disposed || opening) return
    const mounted = ctx.sidebarRight.mounted.getSnapshot()
    const active = isPrisma(mounted)
    if (launcher.getSnapshot().active !== active) patchLauncher(launcher, { active })
    if (!active) {
      autoSession = undefined
      autoWorkspace = undefined
      return
    }
    const workspace = workspaceOf(mounted)
    if (mounted === autoSession && workspace === autoWorkspace) return
    autoSession = mounted
    autoWorkspace = workspace
    void (async () => {
      try {
        if (workspace === undefined) throw new Error(WORKSPACE_REQUIRED)
        const url = await ensureReady(workspace)
        await delay(80)
        await openSurface(url, mounted)
      } catch (cause) {
        patchLauncher(launcher, {
          status: 'failed',
          remote: false,
          projectId: undefined,
          error: cause instanceof Error ? cause.message : String(cause),
        })
      }
    })()
  }

  const unsubscribeSessions = ctx.sessions.list.subscribe(syncSession)
  const unsubscribeMounted = ctx.sidebarRight.mounted.subscribe(syncSession)
  const syncRuntimeState = (): void => {
    if (disposed || opening || document.visibilityState === 'hidden') return
    const workspace = workspaceOf(ctx.sidebarRight.mounted.getSnapshot())
    if (workspace === undefined) return
    void readPrismaRuntime(workspace).then(state => {
      if (disposed || opening) return
      patchLauncher(launcher, {
        status: state.status,
        url: state.url,
        workspace,
        remote: state.remote === true,
        projectId: state.projectId,
        error: state.error?.message,
      })
    }).catch(() => { /* transient fetch failure keeps the last known state */ })
  }
  const timer = setInterval(syncRuntimeState, 30_000)
  syncSession()
  syncRuntimeState()

  return {
    launcher,
    openWorkspace: () => { void openWorkspace() },
    toggleRight,
    openSsh,
    closeSsh,
    connectSsh,
    disconnectSsh,
    forgetSsh,
    dispose: () => {
      disposed = true
      clearInterval(timer)
      unsubscribeSessions()
      unsubscribeMounted()
    },
  }
}
