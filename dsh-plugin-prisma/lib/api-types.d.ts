/** Shared Host/Client shapes for the Prisma integration. */
/** Lifecycle of the managed Prisma server. */
export type PrismaRuntimeStatus = 'stopped' | 'starting' | 'ready' | 'stopping' | 'failed';
/** SSH authentication method used by the connection dialog. */
export type PrismaSshAuthMethod = 'password' | 'privateKey';
/** Non-secret SSH connection settings shown by the connection dialog. */
export interface PrismaSshSettings {
    readonly configured: boolean;
    readonly source: 'none' | 'config' | 'dialog';
    /** Whether this workspace has a profile in the local credential store. */
    readonly remembered?: boolean;
    readonly host?: string;
    readonly port?: number;
    readonly username?: string;
    readonly authMethod?: PrismaSshAuthMethod;
    readonly privateKeyPath?: string;
    readonly hasPrivateKey?: boolean;
    readonly hasPassword?: boolean;
    readonly hasPassphrase?: boolean;
    readonly remotePort?: number;
    readonly localPort?: number;
    readonly hostKeyFingerprint?: string;
    readonly autoReconnect?: boolean;
    readonly prismaUsername?: string;
    readonly hasPrismaPassword?: boolean;
    readonly projectId?: string;
    readonly projectName?: string;
}
/** One SSH connection attempt from the client dialog. */
export interface PrismaSshConnectRequest {
    readonly host: string;
    readonly port: number;
    readonly username: string;
    readonly authMethod: PrismaSshAuthMethod;
    readonly password?: string;
    readonly privateKey?: string;
    readonly privateKeyPath?: string;
    readonly passphrase?: string;
    readonly remotePort: number;
    readonly localPort?: number;
    readonly hostKeyFingerprint?: string;
    readonly autoReconnect?: boolean;
    readonly prismaUsername?: string;
    readonly prismaPassword?: string;
    readonly projectId?: string;
    readonly projectName?: string;
    /** Persist this profile for the workspace; defaults to true. */
    readonly remember?: boolean;
}
/** One structured Prisma integration failure. */
export interface PrismaFailure {
    readonly code: string;
    readonly message: string;
}
/** Snapshot of the managed Prisma server. */
export interface PrismaRuntimeState {
    readonly status: PrismaRuntimeStatus;
    readonly url?: string;
    readonly pid?: number;
    /**
     * `managed` when this Host launched the process, `attached` when it reused a
     * healthy embedded Prisma that was already running.
     */
    readonly ownership?: 'managed' | 'attached';
    /** Application checkout (read-only Python/UI root). */
    readonly home?: string;
    /** Writable user-data root passed as PRISMA_DATA_ROOT. */
    readonly dataRoot?: string;
    /** Agent workspace whose `.prisma` directory this runtime serves. */
    readonly workspace?: string;
    /** Prisma project root inside the workspace (`.prisma`). */
    readonly workspaceRoot?: string;
    /** Shared NSH Prisma root, holding the common software library. */
    readonly sharedRoot?: string;
    /** Whether this runtime uses the workspace-scoped `.prisma` layout. */
    readonly workspaceMode?: boolean;
    /** Whether this runtime is attached to a remote multiuser Prisma server. */
    readonly remote?: boolean;
    /** Active Prisma project id in remote mode. */
    readonly projectId?: string;
    /** Active Prisma project display name in remote mode. */
    readonly projectName?: string;
    /** SSH endpoint that carries the remote connection, when the Host dials it. */
    readonly ssh?: {
        readonly host: string;
        readonly port: number;
        readonly localPort: number;
    };
    readonly python?: string;
    /** ISO timestamp of the current successful start. */
    readonly startedAt?: string;
    readonly error?: PrismaFailure;
    /** Last lines of the captured server log. */
    readonly logTail: readonly string[];
}
/** Response of start/stop. */
export interface PrismaRuntimeResponse {
    readonly ok: boolean;
    readonly state: PrismaRuntimeState;
}
/** Error body returned by the Host routes. */
export interface PrismaErrorResponse {
    readonly error: string;
    readonly code: string;
}
