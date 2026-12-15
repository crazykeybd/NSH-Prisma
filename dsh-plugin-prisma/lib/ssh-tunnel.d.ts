/**
 * SSH tunnel for a remote Prisma server.
 *
 * Mirrors the standalone Prisma connector: password or private-key login,
 * SSH host-key pinning (trust on first use), loopback port forwarding and
 * automatic reconnection. The Host owns the tunnel for the lifetime of the
 * remote runtime; no external `ssh -L` process is required.
 */
/** One SSH endpoint used to reach a remote Prisma service. */
export interface PrismaSshConfig {
    /** SSH server host name or IP address. */
    readonly host?: string;
    /** SSH port; defaults to 22. */
    readonly port?: number;
    /** SSH account name. */
    readonly username?: string;
    /** SSH password; prefer PRISMA_SSH_PASSWORD. */
    readonly password?: string;
    /** Private-key path; takes precedence over password when present. */
    readonly privateKeyPath?: string;
    /** Inline private key (PEM/OpenSSH) instead of privateKeyPath. */
    readonly privateKey?: string;
    /** Private-key passphrase, if any. */
    readonly passphrase?: string;
    /** Loopback host on the server that runs Prisma; defaults to 127.0.0.1. */
    readonly remoteHost?: string;
    /** Prisma port on the server; defaults to 18080. */
    readonly remotePort?: number;
    /** Local loopback port; 0 (default) lets the OS choose. */
    readonly localPort?: number;
    /** Pinned `SHA256:...` host-key fingerprint; otherwise the first key is trusted. */
    readonly hostKeyFingerprint?: string;
    /** Reconnect automatically after a dropped SSH connection; defaults to true. */
    readonly autoReconnect?: boolean;
}
/** Validated SSH configuration with every default applied. */
export interface ResolvedSshConfig {
    readonly host: string;
    readonly port: number;
    readonly username: string;
    readonly password?: string;
    readonly privateKeyPath?: string;
    readonly privateKey?: string;
    readonly passphrase?: string;
    readonly remoteHost: string;
    readonly remotePort: number;
    readonly localPort: number;
    readonly hostKeyFingerprint?: string;
    readonly autoReconnect: boolean;
}
/** A structured tunnel failure the runtime can surface unchanged. */
export declare class SshTunnelError extends Error {
    readonly code: string;
    constructor(code: string, message: string);
}
export interface SshTunnelOptions {
    /** JSON file that remembers trusted host keys per `host:port`. */
    readonly knownHostsFile: string;
    readonly onLog?: (message: string) => void;
    readonly onStateChange?: (state: 'connected' | 'disconnected', detail?: string) => void;
}
/** Merge environment overrides and validate one SSH configuration. */
export declare function resolveSshConfig(input?: PrismaSshConfig): ResolvedSshConfig;
/** True when the config or environment names an SSH endpoint. */
export declare function sshConfigured(input?: PrismaSshConfig): boolean;
/** `SHA256:...` fingerprint of one SSH host key blob. */
export declare function sshHostKeyFingerprint(key: Buffer | string): string;
/** Accept `SHA256:...`, `SHA256/...` or a bare base64 digest. */
export declare function normalizeFingerprint(value: string | undefined): string | undefined;
/** Persisted trust-on-first-use host keys, keyed by `host:port`. */
export declare class SshKnownHosts {
    readonly file: string;
    constructor(file: string);
    private read;
    get(host: string, port: number): string | undefined;
    set(host: string, port: number, fingerprint: string): void;
}
/**
 * One loopback HTTP forwarder backed by an ssh2 client.
 *
 * `start()` resolves once the SSH login succeeds and the local listener is
 * ready. Dropped connections reconnect in the background while the tunnel is
 * active and `autoReconnect` is enabled.
 */
export declare class SshTunnel {
    private readonly options;
    private readonly config;
    private readonly knownHosts;
    private client;
    private server;
    private readonly sockets;
    private active;
    private ready;
    private localPort;
    private attempts;
    private reconnectTimer;
    private fingerprint;
    constructor(config: PrismaSshConfig, options: SshTunnelOptions);
    get url(): string;
    get listeningPort(): number;
    start(): Promise<string>;
    stop(): void;
    private log;
    private destroySockets;
    private authOptions;
    private connectOnce;
    private handleClose;
    private scheduleReconnect;
    private retry;
    private ensureServer;
    private forward;
}
