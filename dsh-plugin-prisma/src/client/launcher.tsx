/** Sidebar entry: start Prisma, focus its DSH Session and mirror the surface on the right. */

import { useSyncExternalStore } from 'react'
import { Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { LauncherState, LauncherStore } from './store.js'
import type { PrismaLocaleKey } from './locales.js'
import type { PrismaSshConnectRequest } from '../api-types.js'
import { PrismaSshDialog } from './ssh-dialog.js'

export type PrismaLauncherProps = PropsRuntime<'sidebar.navigation.action'>
  & PropsLocale<'prisma'>
  & {
    readonly launcher: LauncherStore
    readonly openWorkspace: () => void
    readonly toggleRight: () => void
    readonly openSsh: () => void
    readonly closeSsh: () => void
    readonly connectSsh: (request: PrismaSshConnectRequest) => Promise<void>
    readonly disconnectSsh: () => Promise<void>
    readonly forgetSsh: () => Promise<void>
  }

function PrismaIcon({ size = 16 }: { readonly size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" data-icon="prisma">
      <path d="M2.6 3.4h10.8v9.2H2.6z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M2.6 6.2h10.8M5.4 6.2v6.4" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      <circle cx="8.4" cy="9.1" r="1.1" fill="currentColor" />
    </svg>
  )
}

function ChevronIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function KeyIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="6.5" cy="10" r="3.1" stroke="currentColor" strokeWidth="1.4" />
      <path d="M9.6 10h7.2M13.3 10v2.2M15.2 10v1.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

/** One sidebar row: body opens the DSH Prisma Session, the chevron only toggles the right column. */
export function PrismaLauncher({
  wide,
  t,
  launcher,
  openWorkspace,
  toggleRight,
  openSsh,
  closeSsh,
  connectSsh,
  disconnectSsh,
  forgetSsh,
}: PrismaLauncherProps) {
  const state: LauncherState = useSyncExternalStore(launcher.subscribe, launcher.getSnapshot)
  const statusLabel = t(state.status as PrismaLocaleKey)
  const detail = state.error === 'browserUnavailable'
    ? t('browserUnavailable')
    : state.error === 'workspaceRequired'
      ? t('workspaceRequired')
      : state.error
  const tip = detail ?? `${t('title')} · ${statusLabel}`
  return (
    <>
      <div className="dshPrismaNavRow" data-wide={wide} data-active={state.active ? 'true' : 'false'}>
        <Tooltip label={tip} delayMs={500} disabled={wide}>
          <button
            type="button"
            className="dshPrismaOpen"
            aria-label={t('open')}
            aria-current={state.active ? 'page' : undefined}
            onClick={() => { openWorkspace() }}
          >
            <span className="dshPrismaGlyph"><PrismaIcon size={wide ? 16 : 18} /></span>
            {wide && <span className="dshPrismaLabel">{t('title')}</span>}
            <span className="dshPrismaDot" data-status={state.status} aria-label={statusLabel} />
          </button>
        </Tooltip>
        {wide && (
          <Tooltip label={t('rightPanel')} delayMs={500}>
            <button type="button" className="dshPrismaToggle" aria-label={t('rightPanel')} onClick={() => { toggleRight() }}>
              <ChevronIcon />
            </button>
          </Tooltip>
        )}
      </div>
      <Tooltip label={`${t('ssh')} · ${t('sshHint')}`} delayMs={500} disabled={wide}>
        <button
          type="button"
          className="dshPrismaSshRow"
          data-wide={wide}
          aria-label={t('ssh')}
          onClick={() => { openSsh() }}
        >
          <span className="dshPrismaSshGlyph"><KeyIcon /></span>
          {wide && <span className="dshPrismaSshLabel">{t('ssh')}</span>}
        </button>
      </Tooltip>
      <PrismaSshDialog
        state={state}
        workspace={state.workspace}
        t={t}
        onClose={closeSsh}
        onConnect={connectSsh}
        onDisconnect={disconnectSsh}
        onForget={forgetSsh}
      />
    </>
  )
}
