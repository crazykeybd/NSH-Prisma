/** Host routes that expose the managed Prisma runtime to the Desktop page. */
import type { Context } from '@deepseek-ai/cordis';
import { type PrismaRuntimeConfig } from '../runtime.js';
export declare const ROUTE_STATE = "/api/desktop-next/prisma/state";
export declare const ROUTE_START = "/api/desktop-next/prisma/start";
export declare const ROUTE_STOP = "/api/desktop-next/prisma/stop";
export declare const ROUTE_SSH = "/api/desktop-next/prisma/ssh";
export declare const ROUTE_SSH_DISCONNECT = "/api/desktop-next/prisma/ssh/disconnect";
export declare const ROUTE_SSH_FORGET = "/api/desktop-next/prisma/ssh/forget";
export declare const prismaRoutes: {
    state: string;
    start: string;
    stop: string;
    ssh: string;
    sshDisconnect: string;
    sshForget: string;
};
/**
 * Register the state/start/stop routes. Every request names its Agent
 * workspace; the runtime registry keeps one Prisma process per workspace.
 * @param ctx - Host context carrying the web server.
 * @param config - deployment overrides for the Prisma checkout, Python and data root.
 * @returns a disposer that stops the process tree.
 */
export declare function registerPrismaRoutes(ctx: Context, config: PrismaRuntimeConfig): () => void;
