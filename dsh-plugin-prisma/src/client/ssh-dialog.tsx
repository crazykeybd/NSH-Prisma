/** SSH connection dialog opened from the Prisma sidebar row. */

import { useEffect, useId, useState, type ChangeEvent, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import type { PrismaSshAuthMethod, PrismaSshConnectRequest, PrismaSshSettings } from '../api-types.js'
import type { LauncherState } from './store.js'
import type { PrismaLocaleKey } from './locales.js'

export interface SshDialogProps {
  readonly state: LauncherState
  readonly workspace?: string | undefined
  readonly t: (key: PrismaLocaleKey) => string
  readonly onClose: () => void
  readonly onConnect: (request: PrismaSshConnectRequest) => Promise<void>
  readonly onDisconnect: () => Promise<void>
  readonly onForget: () => Promise<void>
}

interface FormState {
  readonly host: string
  readonly port: string
  readonly username: string
  readonly authMethod: PrismaSshAuthMethod
  readonly password: string
  readonly privateKeyPath: string
  readonly passphrase: string
  readonly remotePort: string
  readonly localPort: string
  readonly hostKeyFingerprint: string
  readonly autoReconnect: boolean
  readonly prismaUsername: string
  readonly prismaPassword: string
  readonly projectId: string
  readonly projectName: string
  readonly remember: boolean
}

function initialForm(settings: PrismaSshSettings | undefined): FormState {
  return {
    host: settings?.host ?? '',
    port: String(settings?.port ?? 22),
    username: settings?.username ?? '',
    authMethod: settings?.authMethod ?? 'password',
    password: '',
    privateKeyPath: settings?.privateKeyPath ?? '',
    passphrase: '',
    remotePort: String(settings?.remotePort ?? 18_080),
    localPort: String(settings?.localPort ?? 0),
    hostKeyFingerprint: settings?.hostKeyFingerprint ?? '',
    autoReconnect: settings?.autoReconnect !== false,
    prismaUsername: settings?.prismaUsername ?? '',
    prismaPassword: '',
    projectId: settings?.projectId ?? '',
    projectName: settings?.projectName ?? '',
    remember: true,
  }
}

function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

function KeyIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <circle cx="6.5" cy="10" r="3.25" stroke="currentColor" strokeWidth="1.4" />
      <path d="M9.75 10h7.1M13.4 10v2.4M15.4 10v1.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Portal-backed SSH settings dialog. Secrets stay in component state until the
 * Host accepts the same-origin connection request.
 */
export function PrismaSshDialog({
  state,
  workspace,
  t,
  onClose,
  onConnect,
  onDisconnect,
  onForget,
}: SshDialogProps) {
  const ids = useId()
  const [form, setForm] = useState<FormState>(() => initialForm(state.sshSettings))
  const [privateKey, setPrivateKey] = useState('')
  const [privateKeyName, setPrivateKeyName] = useState('')
  const [localError, setLocalError] = useState<string | undefined>()

  useEffect(() => {
    setForm(initialForm(state.sshSettings))
    setPrivateKey('')
    setPrivateKeyName('')
    setLocalError(undefined)
  }, [state.sshOpen, state.sshSettings])

  useEffect(() => {
    if (state.sshOpen !== true) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && state.sshBusy !== true) onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => { window.removeEventListener('keydown', onKeyDown) }
  }, [state.sshOpen, state.sshBusy, onClose])

  if (state.sshOpen !== true || typeof document === 'undefined') return null

  const update = <K extends keyof FormState>(key: K, value: FormState[K]): void => {
    setForm(current => ({ ...current, [key]: value }))
  }
  const number = (value: string): number => Number.parseInt(value, 10)
  const detail = state.sshError === 'workspaceRequired'
    ? t('workspaceRequired')
    : state.sshError ?? localError
  const hasStoredPrivateKey = state.sshSettings?.hasPrivateKey === true || form.privateKeyPath !== ''

  function choosePrivateKey(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    if (file === undefined) return
    void file.text().then(value => {
      setPrivateKey(value)
      setPrivateKeyName(file.name)
      setLocalError(undefined)
    }).catch(cause => {
      setLocalError(cause instanceof Error ? cause.message : String(cause))
    })
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    if (form.host.trim() === '') {
      setLocalError(t('sshHostRequired'))
      return
    }
    if (form.username.trim() === '') {
      setLocalError(t('sshUserRequired'))
      return
    }
    const saved = state.sshSettings
    const targetChanged = saved?.configured === true && (
      form.host.trim() !== (saved.host ?? '')
      || number(form.port) !== (saved.port ?? 22)
      || form.username.trim() !== (saved.username ?? '')
    )
    if (form.authMethod === 'password' && form.password === '' && (saved?.hasPassword !== true || targetChanged)) {
      setLocalError(t('sshPasswordRequired'))
      return
    }
    if (form.authMethod === 'privateKey' && privateKey === '' && (!hasStoredPrivateKey || targetChanged)) {
      setLocalError(t('sshKeyRequired'))
      return
    }
    const prismaUserChanged = saved?.prismaUsername !== undefined
      && form.prismaUsername.trim() !== saved.prismaUsername
    if (prismaUserChanged && saved?.hasPrismaPassword === true && form.prismaPassword === '') {
      setLocalError(t('sshPrismaPasswordRequired'))
      return
    }
    const remotePort = number(form.remotePort)
    const localPort = number(form.localPort)
    if (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65_535) {
      setLocalError(t('sshPortRequired'))
      return
    }
    if (!Number.isInteger(localPort) || localPort < 0 || localPort > 65_535) {
      setLocalError(t('sshPortRequired'))
      return
    }
    setLocalError(undefined)
    void onConnect({
      host: form.host.trim(),
      port: number(form.port),
      username: form.username.trim(),
      authMethod: form.authMethod,
      remotePort,
      localPort,
      autoReconnect: form.autoReconnect,
      ...(form.password === '' ? {} : { password: form.password }),
      ...(privateKey === '' ? {} : { privateKey }),
      ...(form.privateKeyPath.trim() === '' ? {} : { privateKeyPath: form.privateKeyPath.trim() }),
      ...(form.passphrase === '' ? {} : { passphrase: form.passphrase }),
      ...(form.hostKeyFingerprint.trim() === ''
        ? {}
        : { hostKeyFingerprint: form.hostKeyFingerprint.trim() }),
      ...(form.prismaUsername.trim() === '' ? {} : { prismaUsername: form.prismaUsername.trim() }),
      ...(form.prismaPassword === '' ? {} : { prismaPassword: form.prismaPassword }),
      ...(form.projectId.trim() === '' ? {} : { projectId: form.projectId.trim() }),
      ...(form.projectName.trim() === '' ? {} : { projectName: form.projectName.trim() }),
      remember: form.remember,
    })
  }

  const titleId = `${ids}-title`
  const hintId = `${ids}-hint`
  return createPortal(
    <div className="dshPrismaSshLayer" role="presentation">
      <button
        type="button"
        className="dshPrismaSshBackdrop"
        aria-label={t('sshClose')}
        onClick={() => { if (state.sshBusy !== true) onClose() }}
      />
      <form
        className="dshPrismaSshDialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={hintId}
        onSubmit={submit}
      >
        <header className="dshPrismaSshHeader">
          <span className="dshPrismaSshHeaderIcon"><KeyIcon /></span>
          <div>
            <h2 id={titleId}>{t('sshTitle')}</h2>
            <p id={hintId}>{t('sshHint')}</p>
          </div>
          <button
            type="button"
            className="dshPrismaSshClose"
            aria-label={t('sshClose')}
            disabled={state.sshBusy === true}
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </header>

        <div className="dshPrismaSshCurrent" data-connected={state.remote === true ? 'true' : 'false'}>
          <span className="dshPrismaSshCurrentDot" />
          <div>
            <strong>
              {state.remote === true
                ? t('sshConnected')
                : state.sshSettings?.remembered === true
                  ? t('sshRemembered')
                  : state.sshSettings?.configured === true
                    ? t('sshConfigured')
                    : t('sshNotConfigured')}
            </strong>
            <small>
              {workspace ?? t('workspaceRequired')}
              {state.sshSettings?.remembered === true ? ` · ${t('sshRememberedHint')}` : ''}
            </small>
          </div>
        </div>

        {detail !== undefined && (
          <div className="dshPrismaSshNotice" role="alert">{detail}</div>
        )}

        <div className="dshPrismaSshScroll">
          <section className="dshPrismaSshSection">
            <h3>{t('sshServerSection')}</h3>
            <div className="dshPrismaSshGrid">
              <label className="dshPrismaSshField dshPrismaSshWide">
                <span>{t('sshHost')}</span>
                <input
                  autoFocus
                  value={form.host}
                  placeholder="192.168.10.20"
                  spellCheck={false}
                  onChange={event => { update('host', event.target.value) }}
                />
              </label>
              <label className="dshPrismaSshField dshPrismaSshPort">
                <span>{t('sshPort')}</span>
                <input
                  type="number"
                  min="1"
                  max="65535"
                  value={form.port}
                  onChange={event => { update('port', event.target.value) }}
                />
              </label>
              <label className="dshPrismaSshField">
                <span>{t('sshUser')}</span>
                <input
                  value={form.username}
                  placeholder="root"
                  spellCheck={false}
                  onChange={event => { update('username', event.target.value) }}
                />
              </label>
            </div>

            <div className="dshPrismaSshAuth">
              <span>{t('sshAuth')}</span>
              <label data-selected={form.authMethod === 'password' ? 'true' : 'false'}>
                <input
                  type="radio"
                  name={`${ids}-auth`}
                  checked={form.authMethod === 'password'}
                  onChange={() => { update('authMethod', 'password') }}
                />
                {t('sshPasswordAuth')}
              </label>
              <label data-selected={form.authMethod === 'privateKey' ? 'true' : 'false'}>
                <input
                  type="radio"
                  name={`${ids}-auth`}
                  checked={form.authMethod === 'privateKey'}
                  onChange={() => { update('authMethod', 'privateKey') }}
                />
                {t('sshPrivateKeyAuth')}
              </label>
            </div>

            {form.authMethod === 'password' ? (
              <label className="dshPrismaSshField">
                <span>{t('sshPassword')}</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  placeholder={state.sshSettings?.hasPassword === true ? t('sshPasswordSaved') : ''}
                  onChange={event => { update('password', event.target.value) }}
                />
              </label>
            ) : (
              <div className="dshPrismaSshKeyBlock">
                <div className="dshPrismaSshKeyRow">
                  <label className="dshPrismaSshFileButton">
                    <KeyIcon />
                    <span>{t('sshChooseKey')}</span>
                    <input type="file" accept=".pem,.key,id_rsa,id_ed25519" onChange={choosePrivateKey} />
                  </label>
                  <span className="dshPrismaSshKeyName">
                    {privateKeyName !== ''
                      ? privateKeyName
                      : hasStoredPrivateKey
                        ? t('sshKeySaved')
                        : t('sshNoKey')}
                  </span>
                </div>
                <label className="dshPrismaSshField">
                  <span>{t('sshPrivateKeyPath')}</span>
                  <input
                    value={form.privateKeyPath}
                    placeholder="C:\Users\Administrator\.ssh\id_ed25519"
                    spellCheck={false}
                    onChange={event => { update('privateKeyPath', event.target.value) }}
                  />
                </label>
                <label className="dshPrismaSshField">
                  <span>{t('sshPassphrase')}</span>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={form.passphrase}
                    placeholder={state.sshSettings?.hasPassphrase === true ? t('sshPasswordSaved') : ''}
                    onChange={event => { update('passphrase', event.target.value) }}
                  />
                </label>
              </div>
            )}

            <div className="dshPrismaSshGrid">
              <label className="dshPrismaSshField">
                <span>{t('sshRemotePort')}</span>
                <input
                  type="number"
                  min="1"
                  max="65535"
                  value={form.remotePort}
                  onChange={event => { update('remotePort', event.target.value) }}
                />
              </label>
              <label className="dshPrismaSshField">
                <span>{t('sshLocalPort')}</span>
                <input
                  type="number"
                  min="0"
                  max="65535"
                  value={form.localPort}
                  onChange={event => { update('localPort', event.target.value) }}
                />
                <small>{t('sshLocalPortHint')}</small>
              </label>
            </div>
            <label className="dshPrismaSshField">
              <span>{t('sshFingerprint')}</span>
              <input
                value={form.hostKeyFingerprint}
                placeholder="SHA256:..."
                spellCheck={false}
                onChange={event => { update('hostKeyFingerprint', event.target.value) }}
              />
              <small>{t('sshFingerprintHint')}</small>
            </label>
            <label className="dshPrismaSshCheck">
              <input
                type="checkbox"
                checked={form.autoReconnect}
                onChange={event => { update('autoReconnect', event.target.checked) }}
              />
              {t('sshAutoReconnect')}
            </label>
            <label className="dshPrismaSshCheck">
              <input
                type="checkbox"
                checked={form.remember}
                onChange={event => { update('remember', event.target.checked) }}
              />
              {t('sshRemember')}
            </label>
          </section>

          <section className="dshPrismaSshSection">
            <h3>{t('sshPrismaSection')}</h3>
            <p className="dshPrismaSshSectionHint">{t('sshPrismaHint')}</p>
            <div className="dshPrismaSshGrid">
              <label className="dshPrismaSshField">
                <span>{t('sshPrismaUser')}</span>
                <input
                  value={form.prismaUsername}
                  spellCheck={false}
                  onChange={event => { update('prismaUsername', event.target.value) }}
                />
              </label>
              <label className="dshPrismaSshField">
                <span>{t('sshPrismaPassword')}</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={form.prismaPassword}
                  placeholder={state.sshSettings?.hasPrismaPassword === true ? t('sshPasswordSaved') : ''}
                  onChange={event => { update('prismaPassword', event.target.value) }}
                />
              </label>
              <label className="dshPrismaSshField">
                <span>{t('sshProjectId')}</span>
                <input
                  value={form.projectId}
                  onChange={event => { update('projectId', event.target.value) }}
                />
              </label>
              <label className="dshPrismaSshField">
                <span>{t('sshProjectName')}</span>
                <input
                  value={form.projectName}
                  onChange={event => { update('projectName', event.target.value) }}
                />
              </label>
            </div>
          </section>
        </div>

        <footer className="dshPrismaSshFooter">
          {state.remote === true && (
            <button
              type="button"
              className="dshPrismaSshDanger"
              disabled={state.sshBusy === true}
              onClick={() => { void onDisconnect() }}
            >
              {t('sshDisconnect')}
            </button>
          )}
          {state.remote !== true && state.sshSettings?.remembered === true && (
            <button
              type="button"
              className="dshPrismaSshQuiet"
              disabled={state.sshBusy === true}
              onClick={() => { void onForget() }}
            >
              {t('sshForget')}
            </button>
          )}
          <span className="dshPrismaSshSpacer" />
          <button type="button" className="dshPrismaSshCancel" disabled={state.sshBusy === true} onClick={onClose}>
            {t('sshCancel')}
          </button>
          <button type="submit" className="dshPrismaSshConnect" disabled={state.sshBusy === true}>
            {state.sshBusy === true ? t('sshConnecting') : t('sshConnect')}
          </button>
        </footer>
      </form>
    </div>,
    document.body,
  )
}
