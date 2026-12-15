/** Host plugin: owns the managed Prisma server and its Desktop routes. */
import { registerPrismaRoutes } from './host/routes.js';
export const name = 'prisma';
export const inject = ['webServer'];
/**
 * Start the integration's Host face.
 * @param ctx - Host context.
 * @param config - optional path overrides.
 */
export function apply(ctx, config = {}) {
    ctx.effect(() => registerPrismaRoutes(ctx, config), 'prisma: managed runtime routes');
}
export { prismaRoutes, ROUTE_SSH, ROUTE_SSH_DISCONNECT, ROUTE_SSH_FORGET, ROUTE_START, ROUTE_STATE, ROUTE_STOP, } from './host/routes.js';
export { PrismaRuntimeError, prismaRuntime, releasePrismaRuntime, stopAllPrismaRuntimes, } from './runtime.js';
