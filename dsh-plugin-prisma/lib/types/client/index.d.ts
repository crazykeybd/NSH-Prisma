/** Client plugin: the sidebar entry that opens the Prisma Session and right-column surface. */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import { type PrismaLocaleKey } from './locales.js';
declare module '@deepseek-ai/dsh-client-ui-slots' {
    interface LocaleNamespaceMap {
        prisma: PrismaLocaleKey;
    }
}
export declare const NS = "prisma";
export declare const inject: string[];
/**
 * Register the Prisma entry. The versioned sidebar patch declares
 * `sidebar.navigation.action`; an unpatched release falls back to the footer
 * slot so the product still has an entry.
 * @param ctx - Client root context.
 */
export declare function apply(ctx: ClientContext): void;
