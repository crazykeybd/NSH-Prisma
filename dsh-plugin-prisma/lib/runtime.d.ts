/**
 * One managed Prisma server per Agent workspace (or one shared server in the
 * legacy global mode).
 *
 * Prisma is a Python application. The Host owns its lifetime: it resolves the
 * checkout and a Python with Prisma's dependencies, seeds a writable data root
 * under the DSH home, starts the server on an OS-assigned loopback port, waits
 * for its port file and health endpoint, and terminates the whole process tree
 * on stop or plugin disposal. The embedded flag makes Prisma reject every
 * `/api/ai/*` route so the DSH Agent stays the only assistant.
 */
import type { PrismaFailure, PrismaRuntimeState } from './api-types.js';
import { type PrismaSshConfig } from './ssh-tunnel.js';
/** One remote Prisma project selected for a single Agent call. */
export interface PrismaRemoteProject {
    readonly id?: string;
    readonly name?: string;
}
/**
 * Run one Prisma tool operation against a session-selected remote project.
 *
 * The runtime itself is shared by every Session in one workspace, so the
 * selection travels through AsyncLocalStorage instead of mutable runtime
 * state. Calls without a context keep the workspace-bound project.
 */
export declare function withPrismaProject<T>(project: PrismaRemoteProject | undefined, run: () => T): T;
/** The remote project selected for the current Agent call, if any. */
export declare function currentPrismaProject(): PrismaRemoteProject | undefined;
/** Explicit overrides for one deployment. */
export interface PrismaRuntimeConfig {
    /** Prisma application checkout (`.../Prisma/prisma`). */
    readonly home?: string;
    /** Python executable that can import openpyxl and yaml. */
    readonly python?: string;
    /** Writable data root; defaults to `<DSH home>/prisma` outside workspace mode. */
    readonly dataRoot?: string;
    /** Agent workspace; its `.prisma` directory becomes the Prisma project root. */
    readonly workspace?: string;
    /** Shared NSH Prisma root; its `software-library` is shared by every workspace. */
    readonly sharedRoot?: string;
    /** Attach to an already-running embedded Prisma instead of spawning one. */
    readonly url?: string;
    /**
     * Attach to a remote Prisma server instead of spawning one. This is required
     * for a non-loopback URL and for a multiuser server whose health endpoint
     * reports `embedded: false`.
     */
    readonly remote?: boolean;
    /** Remote Prisma username. Passwords should come from the environment. */
    readonly username?: string;
    /** Remote Prisma password. Never write this into logs or diagnostics. */
    readonly password?: string;
    /** Project id to activate after logging in to a remote server. */
    readonly projectId?: string;
    /** Project display name to resolve when no project id is configured. */
    readonly projectName?: string;
    /**
     * Per-workspace remote projects. Keys are absolute workspace paths or their
     * basenames; values name the project to activate for that workspace.
     */
    readonly projects?: Readonly<Record<string, PrismaRemoteProject>>;
    /**
     * SSH endpoint for the remote Prisma service. When set (and `remote` is not
     * false), the Host opens its own port-forwarding tunnel instead of requiring
     * an external `ssh -L` process or a pre-forwarded `url`.
     */
    readonly ssh?: PrismaSshConfig;
}
/** Options for one call through {@link PrismaRuntime.api}. */
export interface PrismaApiOptions {
    readonly method?: string;
    readonly body?: unknown;
    readonly timeoutMs?: number;
    /**
     * Administrative calls that manage projects must not activate the current
     * project first. Normal data calls keep the default activation guard.
     */
    readonly skipProjectActivation?: boolean;
}
/** A structured runtime failure the routes and tools can report. */
export declare class PrismaRuntimeError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
    get detail(): PrismaFailure;
}
/**
 * One runtime per Agent workspace. Sessions in the same workspace share the
 * managed server; different workspaces get independent processes and ports so
 * their `.prisma` roots never mix.
 */
export declare function prismaRuntime(config?: PrismaRuntimeConfig): PrismaRuntime;
/** Release one stopped runtime so a later call can start a fresh process. */
export declare function releasePrismaRuntime(runtime: PrismaRuntime): void;
/** Stop every workspace runtime; used when the owning plugin scope is disposed. */
export declare function stopAllPrismaRuntimes(): Promise<void>;
export declare class PrismaRuntime {
    private config;
    private child;
    private status;
    private url;
    private pid;
    private ownership;
    private pythonLabel;
    private home;
    private dataRoot;
    private workspace;
    private workspaceRoot;
    private sharedRoot;
    private workspaceMode;
    private remote;
    private multiuser;
    private projectId;
    private projectName;
    private ssh;
    private sshEndpoint;
    private sessionToken;
    private startedAt;
    private failure;
    private readonly logTail;
    private starting;
    private stopping;
    constructor(config?: PrismaRuntimeConfig);
    configure(config: PrismaRuntimeConfig): void;
    snapshot(): PrismaRuntimeState;
    /** Start Prisma once; concurrent callers share the same attempt. */
    start(): Promise<PrismaRuntimeState>;
    /** Ensure a ready server and return its base URL. */
    ensureStarted(): Promise<string>;
    /** True when this runtime targets a remote server, before or after start. */
    isRemote(): boolean;
    /** Re-check an attached server so state reads do not report a dead process. */
    refresh(): Promise<PrismaRuntimeState>;
    /** Stop the managed process tree; safe to call repeatedly. */
    stop(): Promise<PrismaRuntimeState>;
    /** Call one Prisma REST route through the current base URL. */
    api<T>(path: string, options?: PrismaApiOptions): Promise<T>;
    private apiAttempt;
    private remoteLockKey;
    private hasRemoteProject;
    private remoteConfigured;
    private send;
    private parseResponse;
    private fetchRemoteJson;
    private attachRemote;
    private login;
    private activateRemoteProject;
    private waitForRemoteHealth;
    private readResponse;
    private clearRemoteSession;
    private stopTunnel;
    private doStart;
    private doStop;
    private prepareDataRoot;
    private adoptPublished;
    private markAttached;
    private waitForPortFile;
    private waitForHealth;
    private withLog;
    private pushLog;
    private appendLogFile;
}
/**
 * Resolve the Prisma application checkout.
 * @param configured - Plugin configuration value, which takes precedence.
 * @param cwd - Directory the Host was started from.
 * @param env - Environment carrying `PRISMA_HOME`.
 * @returns The checkout containing `api/server.py`.
 */
export declare function resolvePrismaHome(configured: string | undefined, cwd?: string, env?: NodeJS.ProcessEnv): string;
/**
 * Resolve the Prisma project root.
 *
 * In workspace mode the Agent's workspace is the project boundary, so every
 * Prisma file lives under `<workspace>/.prisma`. Without a workspace the Host
 * keeps the previous shared `<DSH home>/prisma` layout.
 */
export declare function resolveDataRoot(configured: string | undefined, home: string, workspace?: string): string;
/** Resolve the shared NSH Prisma root that holds the cross-workspace software library. */
export declare function resolveSharedRoot(configured?: string): string;
