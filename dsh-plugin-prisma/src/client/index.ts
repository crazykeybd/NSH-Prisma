/** Client plugin: the sidebar entry that opens the Prisma Session and right-column surface. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-browser/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import { createPrismaLauncherController } from './controller.js'
import { PrismaLauncher } from './launcher.js'
import { en, zh, type PrismaLocaleKey } from './locales.js'
import { createLauncherStore } from './store.js'
import { installPrismaStyles } from './styles.js'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    prisma: PrismaLocaleKey
  }
}

export const NS = 'prisma'
export const inject = ['slots', 'locale', 'sessions', 'uiWorkspace', 'sidebarRight']

/**
 * Register the Prisma entry. The versioned sidebar patch declares
 * `sidebar.navigation.action`; an unpatched release falls back to the footer
 * slot so the product still has an entry.
 * @param ctx - Client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'prisma: dictionaries')
  ctx.effect(() => installPrismaStyles(), 'prisma: styles')
  const launcher = createLauncherStore()
  const controller = createPrismaLauncherController(ctx, launcher)
  ctx.effect(() => () => { controller.dispose() }, 'prisma: session observer')

  const registerNavigation = (): (() => void) =>
    ctx.slots.inject('sidebar.navigation.action', () => ctx.slots.register({
      name: 'sidebar.navigation.action',
      id: 'prisma',
      order: 5,
      label: () => ctx.locale.bind(NS)('title'),
      locale: NS,
      inject: () => ({ ...controller }),
    }, PrismaLauncher))

  const registerFooter = (): (() => void) =>
    ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
      name: 'sidebar.footer.action',
      id: 'prisma',
      order: 5,
      label: () => ctx.locale.bind(NS)('title'),
      locale: NS,
      inject: () => ({ ...controller }),
    }, PrismaLauncher))

  ctx.effect(() => {
    const entry = registerNavigation()
    let fallback: (() => void) | undefined
    const timer = setTimeout(() => {
      const slots = ctx.slots as unknown as { spec?: (key: string) => unknown }
      if (slots.spec?.('sidebar.navigation.action') !== undefined) return
      fallback = registerFooter()
    }, 600)
    return () => {
      clearTimeout(timer)
      fallback?.()
      entry()
    }
  }, 'prisma: sidebar entry')
}
