/**
 * Durable SSH profiles for the connection dialog, kept in the local credential
 * store so passwords and inline private keys never appear in settings files or
 * logs. Profiles are addressed by the same runtime key the routes use, which is
 * the (lower-cased on Windows) Agent workspace path; an empty key is the
 * workspace-less runtime.
 */
export const SSH_PROFILE_RECORD = 'prisma/ssh-profiles';
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function text(value) {
    if (typeof value !== 'string')
        return undefined;
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
}
function secret(value) {
    return typeof value === 'string' && value !== '' ? value : undefined;
}
function port(value, allowZero) {
    if (typeof value !== 'number' || !Number.isInteger(value))
        return undefined;
    const minimum = allowZero ? 0 : 1;
    return value >= minimum && value <= 65_535 ? value : undefined;
}
function sanitizeSsh(value) {
    if (!isRecord(value))
        return undefined;
    const host = text(value.host);
    const username = text(value.username);
    if (host === undefined || username === undefined)
        return undefined;
    const password = secret(value.password);
    const privateKey = secret(value.privateKey);
    const privateKeyPath = text(value.privateKeyPath);
    const passphrase = secret(value.passphrase);
    const remoteHost = text(value.remoteHost);
    const sshPort = port(value.port, false);
    const remotePort = port(value.remotePort, false);
    const localPort = port(value.localPort, true);
    const hostKeyFingerprint = text(value.hostKeyFingerprint);
    return {
        host,
        username,
        ...(sshPort === undefined ? {} : { port: sshPort }),
        ...(password === undefined ? {} : { password }),
        ...(privateKey === undefined ? {} : { privateKey }),
        ...(privateKeyPath === undefined ? {} : { privateKeyPath }),
        ...(passphrase === undefined ? {} : { passphrase }),
        ...(remoteHost === undefined ? {} : { remoteHost }),
        ...(remotePort === undefined ? {} : { remotePort }),
        ...(localPort === undefined ? {} : { localPort }),
        ...(hostKeyFingerprint === undefined ? {} : { hostKeyFingerprint }),
        ...(typeof value.autoReconnect === 'boolean' ? { autoReconnect: value.autoReconnect } : {}),
    };
}
function sanitizeProfile(value) {
    if (!isRecord(value))
        return undefined;
    const ssh = sanitizeSsh(value.ssh);
    if (ssh === undefined)
        return undefined;
    const username = text(value.username);
    const password = secret(value.password);
    const updatedAt = text(value.updatedAt);
    return {
        ssh,
        ...(username === undefined ? {} : { username }),
        ...(password === undefined ? {} : { password }),
        projectId: text(value.projectId) ?? '',
        projectName: text(value.projectName) ?? '',
        ...(updatedAt === undefined ? {} : { updatedAt }),
    };
}
/** Read every valid profile out of a stored record payload, ignoring damage. */
export function readSshProfiles(payload) {
    const profiles = new Map();
    if (!isRecord(payload) || payload.version !== 1 || !isRecord(payload.profiles)) {
        return profiles;
    }
    for (const [key, value] of Object.entries(payload.profiles)) {
        const profile = sanitizeProfile(value);
        if (profile !== undefined)
            profiles.set(key, profile);
    }
    return profiles;
}
function document(profiles) {
    return { version: 1, profiles: Object.fromEntries(profiles) };
}
/** Credential-backed profile store; failures are reported, never thrown. */
export class SshProfileStore {
    #credentials;
    #warn;
    /**
     * @param credentials - resolves the Host credentials service on every access,
     * because the service may mount after this plugin.
     * @param warn - diagnostic sink; must not receive secret values.
     */
    constructor(credentials, warn = () => { }) {
        this.#credentials = credentials;
        this.#warn = warn;
    }
    /** Every stored profile, or an empty map when storage is unavailable. */
    async load() {
        const store = this.#credentials();
        if (store === undefined) {
            this.#warn('SSH profiles are unavailable: the credentials service is not mounted.');
            return new Map();
        }
        try {
            const record = await store.readRecord(SSH_PROFILE_RECORD);
            if (record === undefined)
                return new Map();
            return readSshProfiles(record.payload);
        }
        catch (cause) {
            this.#warn(`SSH profiles could not be read: ${cause instanceof Error ? cause.message : String(cause)}`);
            return new Map();
        }
    }
    /** Insert or replace one profile; returns whether the write committed. */
    async save(key, profile) {
        const store = this.#credentials();
        if (store === undefined) {
            this.#warn('SSH profile was not saved: the credentials service is not mounted.');
            return false;
        }
        const sanitized = sanitizeProfile({
            ...profile,
            updatedAt: new Date().toISOString(),
        });
        if (sanitized === undefined) {
            this.#warn('SSH profile was not saved: the profile is incomplete.');
            return false;
        }
        try {
            await store.modifyRecord(SSH_PROFILE_RECORD, async (current) => {
                const profiles = readSshProfiles(current?.payload);
                profiles.set(key, sanitized);
                return { kind: 'grant', payload: document(profiles) };
            });
            return true;
        }
        catch (cause) {
            this.#warn(`SSH profile could not be saved: ${cause instanceof Error ? cause.message : String(cause)}`);
            return false;
        }
    }
    /** Remove one profile; returns whether the removal committed. */
    async remove(key) {
        const store = this.#credentials();
        if (store === undefined) {
            this.#warn('SSH profile was not removed: the credentials service is not mounted.');
            return false;
        }
        try {
            await store.modifyRecord(SSH_PROFILE_RECORD, async (current) => {
                const profiles = readSshProfiles(current?.payload);
                if (!profiles.delete(key))
                    return undefined;
                return { kind: 'grant', payload: document(profiles) };
            });
            return true;
        }
        catch (cause) {
            this.#warn(`SSH profile could not be removed: ${cause instanceof Error ? cause.message : String(cause)}`);
            return false;
        }
    }
}
