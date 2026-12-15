/** Controller behind the sidebar entry: runtime lifecycle, DSH Session and right-column mirror. */
import type { Context } from '@deepseek-ai/cordis';
import type { PrismaSshConnectRequest } from '../api-types.js';
import { type LauncherStore } from './store.js';
/** The launcher's imperative face, injected into the sidebar component. */
export interface PrismaLauncherController {
    readonly launcher: LauncherStore;
    openWorkspace(): void;
    toggleRight(): void;
    openSsh(): void;
    closeSsh(): void;
    connectSsh(request: PrismaSshConnectRequest): Promise<void>;
    disconnectSsh(): Promise<void>;
    forgetSsh(): Promise<void>;
    dispose(): void;
}
export declare function createPrismaLauncherController(ctx: Context, launcher: LauncherStore): PrismaLauncherController;
