/**
 * Durable SSH profiles for the connection dialog, kept in the local credential
 * store so passwords and inline private keys never appear in settings files or
 * logs. Profiles are addressed by the same runtime key the routes use, which is
 * the (lower-cased on Windows) Agent workspace path; an empty key is the
 * workspace-less runtime.
 */
import type { PrismaSshConfig } from '../ssh-tunnel.js';
/** One persisted SSH profile plus the Prisma sign-in it belongs to. */
export interface SshProfile {
    readonly ssh: PrismaSshConfig;
    readonly username?: string;
    readonly password?: string;
    readonly projectId: string;
    readonly projectName: string;
    readonly updatedAt?: string;
}
/** The subset of one stored credential record this module reads and writes. */
export interface SshCredentialRecord {
    readonly kind: string;
    readonly payload?: unknown;
}
/**
 * Structural view of `ctx.credentials`. The real service brands its record
 * keys, but at runtime a key is the plain `<scope>/<id>` string, so this
 * interface lets the store stay testable without importing the service.
 */
export interface SshCredentialStore {
    readRecord(key: string): Promise<SshCredentialRecord | undefined>;
    modifyRecord(key: string, mutate: (current: SshCredentialRecord | undefined) => Promise<SshCredentialRecord | undefined>): Promise<SshCredentialRecord | undefined>;
}
export declare const SSH_PROFILE_RECORD = "prisma/ssh-profiles";
/** Read every valid profile out of a stored record payload, ignoring damage. */
export declare function readSshProfiles(payload: unknown): Map<string, SshProfile>;
/** Credential-backed profile store; failures are reported, never thrown. */
export declare class SshProfileStore {
    #private;
    /**
     * @param credentials - resolves the Host credentials service on every access,
     * because the service may mount after this plugin.
     * @param warn - diagnostic sink; must not receive secret values.
     */
    constructor(credentials: () => SshCredentialStore | undefined, warn?: (message: string) => void);
    /** Every stored profile, or an empty map when storage is unavailable. */
    load(): Promise<Map<string, SshProfile>>;
    /** Insert or replace one profile; returns whether the write committed. */
    save(key: string, profile: SshProfile): Promise<boolean>;
    /** Remove one profile; returns whether the removal committed. */
    remove(key: string): Promise<boolean>;
}
