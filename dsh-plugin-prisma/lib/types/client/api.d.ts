/** Same-origin calls into the Prisma integration's Host routes. */
import type { PrismaRuntimeState, PrismaSshConnectRequest, PrismaSshSettings } from '../api-types.js';
export declare function readPrismaRuntime(workspace?: string, signal?: AbortSignal): Promise<PrismaRuntimeState>;
export declare function startPrismaRuntime(workspace?: string): Promise<PrismaRuntimeState>;
export declare function stopPrismaRuntime(workspace?: string): Promise<PrismaRuntimeState>;
export declare function readPrismaSsh(workspace?: string, signal?: AbortSignal): Promise<PrismaSshSettings>;
export declare function connectPrismaSsh(workspace: string | undefined, request: PrismaSshConnectRequest): Promise<PrismaRuntimeState>;
export declare function disconnectPrismaSsh(workspace?: string): Promise<PrismaRuntimeState>;
export declare function forgetPrismaSsh(workspace?: string): Promise<PrismaRuntimeState>;
