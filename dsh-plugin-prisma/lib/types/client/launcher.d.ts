/** Sidebar entry: start Prisma, focus its DSH Session and mirror the surface on the right. */
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots';
import type { LauncherStore } from './store.js';
import type { PrismaSshConnectRequest } from '../api-types.js';
export type PrismaLauncherProps = PropsRuntime<'sidebar.navigation.action'> & PropsLocale<'prisma'> & {
    readonly launcher: LauncherStore;
    readonly openWorkspace: () => void;
    readonly toggleRight: () => void;
    readonly openSsh: () => void;
    readonly closeSsh: () => void;
    readonly connectSsh: (request: PrismaSshConnectRequest) => Promise<void>;
    readonly disconnectSsh: () => Promise<void>;
    readonly forgetSsh: () => Promise<void>;
};
/** One sidebar row: body opens the DSH Prisma Session, the chevron only toggles the right column. */
export declare function PrismaLauncher({ wide, t, launcher, openWorkspace, toggleRight, openSsh, closeSsh, connectSsh, disconnectSsh, forgetSsh, }: PrismaLauncherProps): import("react").JSX.Element;
