/** SSH connection dialog opened from the Prisma sidebar row. */
import type { PrismaSshConnectRequest } from '../api-types.js';
import type { LauncherState } from './store.js';
import type { PrismaLocaleKey } from './locales.js';
export interface SshDialogProps {
    readonly state: LauncherState;
    readonly workspace?: string | undefined;
    readonly t: (key: PrismaLocaleKey) => string;
    readonly onClose: () => void;
    readonly onConnect: (request: PrismaSshConnectRequest) => Promise<void>;
    readonly onDisconnect: () => Promise<void>;
    readonly onForget: () => Promise<void>;
}
/**
 * Portal-backed SSH settings dialog. Secrets stay in component state until the
 * Host accepts the same-origin connection request.
 */
export declare function PrismaSshDialog({ state, workspace, t, onClose, onConnect, onDisconnect, onForget, }: SshDialogProps): import("react").ReactPortal | null;
