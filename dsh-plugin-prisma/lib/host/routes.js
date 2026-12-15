/** Host routes that expose the managed Prisma runtime to the Desktop page. */
import { PrismaRuntimeError, prismaRuntime, releasePrismaRuntime, stopAllPrismaRuntimes, } from '../runtime.js';
import { sendJson } from './http.js';
import { mutationAllowed, requestAllowed } from './request-authority.js';
import { SshProfileStore } from './ssh-store.js';
export const ROUTE_STATE = '/api/desktop-next/prisma/state';
export const ROUTE_START = '/api/desktop-next/prisma/start';
export const ROUTE_STOP = '/api/desktop-next/prisma/stop';
export const ROUTE_SSH = '/api/desktop-next/prisma/ssh';
export const ROUTE_SSH_DISCONNECT = '/api/desktop-next/prisma/ssh/disconnect';
export const ROUTE_SSH_FORGET = '/api/desktop-next/prisma/ssh/forget';
export const prismaRoutes = {
    state: ROUTE_STATE,
    start: ROUTE_START,
    stop: ROUTE_STOP,
    ssh: ROUTE_SSH,
    sshDisconnect: ROUTE_SSH_DISCONNECT,
    sshForget: ROUTE_SSH_FORGET,
};
function failure(res, cause) {
    if (cause instanceof PrismaRuntimeError) {
        sendJson(res, 503, { error: cause.message, code: cause.code });
        return;
    }
    sendJson(res, 500, {
        error: cause instanceof Error ? cause.message : String(cause),
        code: 'prisma-runtime-failed',
    });
}
function workspaceOf(req) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const value = url.searchParams.get('workspace')?.trim();
    return value === undefined || value === '' ? undefined : value;
}
function runtimeKey(workspace) {
    if (workspace === undefined)
        return '';
    return process.platform === 'win32' ? workspace.toLowerCase() : workspace;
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
function port(value, fallback, allowZero) {
    const parsed = value === undefined || value === '' ? fallback : Number(value);
    const minimum = allowZero ? 0 : 1;
    if (!Number.isInteger(parsed) || parsed < minimum || parsed > 65_535) {
        throw new PrismaRuntimeError('ssh-port-invalid', `Port must be between ${minimum} and 65535.`);
    }
    return parsed;
}
async function readJson(req) {
    const chunks = [];
    let length = 0;
    for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        length += buffer.length;
        if (length > 1024 * 1024) {
            throw new PrismaRuntimeError('request-too-large', 'SSH settings exceed the 1 MiB limit.');
        }
        chunks.push(buffer);
    }
    const source = Buffer.concat(chunks).toString('utf8').trim();
    if (source === '')
        return {};
    let value;
    try {
        value = JSON.parse(source);
    }
    catch {
        throw new PrismaRuntimeError('invalid-json', 'SSH settings must be valid JSON.');
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new PrismaRuntimeError('invalid-json', 'SSH settings must be a JSON object.');
    }
    return value;
}
function connectionRequest(value) {
    const host = text(value.host);
    const username = text(value.username);
    if (host === undefined) {
        throw new PrismaRuntimeError('ssh-host-missing', 'SSH host is required.');
    }
    if (username === undefined) {
        throw new PrismaRuntimeError('ssh-username-missing', 'SSH username is required.');
    }
    const authMethod = value.authMethod === 'privateKey' ? 'privateKey' : 'password';
    const localPort = value.localPort === undefined
        ? 0
        : port(value.localPort, 0, true);
    const password = secret(value.password);
    const privateKey = secret(value.privateKey);
    const privateKeyPath = text(value.privateKeyPath);
    const passphrase = secret(value.passphrase);
    const hostKeyFingerprint = text(value.hostKeyFingerprint);
    const prismaUsername = text(value.prismaUsername);
    const prismaPassword = secret(value.prismaPassword);
    const projectId = text(value.projectId);
    const projectName = text(value.projectName);
    return {
        host,
        port: port(value.port, 22, false),
        username,
        authMethod,
        remotePort: port(value.remotePort, 18_080, false),
        localPort,
        ...(password === undefined ? {} : { password }),
        ...(privateKey === undefined ? {} : { privateKey }),
        ...(privateKeyPath === undefined ? {} : { privateKeyPath }),
        ...(passphrase === undefined ? {} : { passphrase }),
        ...(hostKeyFingerprint === undefined ? {} : { hostKeyFingerprint }),
        ...(value.autoReconnect === false ? { autoReconnect: false } : {}),
        ...(prismaUsername === undefined ? {} : { prismaUsername }),
        ...(prismaPassword === undefined ? {} : { prismaPassword }),
        ...(projectId === undefined ? {} : { projectId }),
        ...(projectName === undefined ? {} : { projectName }),
        ...(value.remember === false ? { remember: false } : {}),
    };
}
function overrideFor(request, base, existing) {
    const previous = existing?.ssh ?? base.ssh;
    const sameTarget = previous !== undefined
        && previous.host?.trim() === request.host
        && (previous.port ?? 22) === request.port
        && previous.username?.trim() === request.username;
    const privateKey = request.privateKey ?? (sameTarget ? previous?.privateKey : undefined);
    const privateKeyPath = request.privateKeyPath ?? (sameTarget ? previous?.privateKeyPath : undefined);
    const password = request.password
        ?? (sameTarget ? previous?.password : undefined)
        ?? process.env.PRISMA_SSH_PASSWORD;
    const passphrase = request.passphrase
        ?? (sameTarget ? previous?.passphrase : undefined)
        ?? process.env.PRISMA_SSH_PASSPHRASE;
    const previousPrismaUser = existing?.username ?? base.username ?? process.env.PRISMA_REMOTE_USERNAME;
    const samePrismaUser = request.prismaUsername === undefined
        || request.prismaUsername === previousPrismaUser;
    const prismaPassword = request.prismaPassword
        ?? (samePrismaUser ? existing?.password ?? base.password : undefined)
        ?? process.env.PRISMA_REMOTE_PASSWORD;
    if (request.authMethod === 'privateKey' && privateKey === undefined && privateKeyPath === undefined) {
        throw new PrismaRuntimeError('ssh-private-key-missing', 'Choose an SSH private-key file.');
    }
    if (request.authMethod === 'password' && password === undefined) {
        throw new PrismaRuntimeError('ssh-password-missing', 'Enter the SSH password.');
    }
    const ssh = {
        host: request.host,
        port: request.port,
        username: request.username,
        remotePort: request.remotePort,
        localPort: request.localPort ?? 0,
        ...(request.authMethod === 'privateKey'
            ? {
                ...(privateKey === undefined ? {} : { privateKey }),
                ...(privateKeyPath === undefined ? {} : { privateKeyPath }),
                ...(passphrase === undefined ? {} : { passphrase }),
            }
            : password === undefined ? {} : { password }),
        ...(request.hostKeyFingerprint === undefined
            ? {}
            : { hostKeyFingerprint: request.hostKeyFingerprint }),
        autoReconnect: request.autoReconnect !== false,
    };
    return {
        ssh,
        projectId: request.projectId ?? '',
        projectName: request.projectName ?? '',
        ...(request.prismaUsername === undefined ? {} : { username: request.prismaUsername }),
        ...(prismaPassword === undefined ? {} : { password: prismaPassword }),
    };
}
function withOverride(config, workspace, override) {
    const base = workspace === undefined ? config : { ...config, workspace };
    if (override === undefined)
        return base;
    return {
        ...base,
        remote: true,
        ssh: override.ssh,
        projectId: override.projectId,
        projectName: override.projectName,
        ...(override.username === undefined ? {} : { username: override.username }),
        ...(override.password === undefined ? {} : { password: override.password }),
    };
}
function settingsFor(config, override, remembered, active) {
    const ssh = override?.ssh ?? config.ssh;
    const password = override?.ssh.password
        ?? config.ssh?.password
        ?? process.env.PRISMA_SSH_PASSWORD;
    const privateKey = override?.ssh.privateKey
        ?? config.ssh?.privateKey
        ?? process.env.PRISMA_SSH_PRIVATE_KEY;
    const privateKeyPath = override?.ssh.privateKeyPath
        ?? config.ssh?.privateKeyPath
        ?? process.env.PRISMA_SSH_PRIVATE_KEY_PATH;
    const passphrase = override?.ssh.passphrase
        ?? config.ssh?.passphrase
        ?? process.env.PRISMA_SSH_PASSPHRASE;
    const prismaPassword = override?.password
        ?? config.password
        ?? process.env.PRISMA_REMOTE_PASSWORD;
    const host = text(ssh?.host);
    const sshUsername = text(ssh?.username);
    const privateKeyPathText = text(privateKeyPath);
    const fingerprint = text(ssh?.hostKeyFingerprint);
    const prismaUsername = text(override?.username ?? config.username ?? process.env.PRISMA_REMOTE_USERNAME);
    const projectId = text(active.projectId ?? override?.projectId ?? config.projectId);
    const projectName = text(active.projectName ?? override?.projectName ?? config.projectName);
    return {
        configured: host !== undefined,
        source: override !== undefined ? 'dialog' : host !== undefined ? 'config' : 'none',
        ...(remembered ? { remembered: true } : {}),
        ...(host === undefined ? {} : { host }),
        ...(ssh?.port === undefined ? {} : { port: ssh.port }),
        ...(sshUsername === undefined ? {} : { username: sshUsername }),
        authMethod: privateKeyPath !== undefined || privateKey !== undefined ? 'privateKey' : 'password',
        ...(privateKeyPathText === undefined ? {} : { privateKeyPath: privateKeyPathText }),
        hasPrivateKey: privateKey !== undefined || privateKeyPath !== undefined,
        hasPassword: password !== undefined,
        hasPassphrase: passphrase !== undefined,
        ...(ssh?.remotePort === undefined ? {} : { remotePort: ssh.remotePort }),
        ...(ssh?.localPort === undefined ? {} : { localPort: ssh.localPort }),
        ...(fingerprint === undefined ? {} : { hostKeyFingerprint: fingerprint }),
        ...(ssh?.autoReconnect === undefined ? {} : { autoReconnect: ssh.autoReconnect }),
        ...(prismaUsername === undefined ? {} : { prismaUsername }),
        hasPrismaPassword: prismaPassword !== undefined,
        ...(projectId === undefined ? {} : { projectId }),
        ...(projectName === undefined ? {} : { projectName }),
    };
}
/**
 * Register the state/start/stop routes. Every request names its Agent
 * workspace; the runtime registry keeps one Prisma process per workspace.
 * @param ctx - Host context carrying the web server.
 * @param config - deployment overrides for the Prisma checkout, Python and data root.
 * @returns a disposer that stops the process tree.
 */
export function registerPrismaRoutes(ctx, config) {
    const expectedPort = ctx.webServer.port;
    const overrides = new Map();
    const saved = new Map();
    let disposed = false;
    let hydrated = false;
    let hydration;
    const credentials = () => ctx.get('credentials');
    const store = new SshProfileStore(credentials, message => { ctx.logger('prisma').warn(message); });
    const ready = async () => {
        if (hydrated)
            return;
        if (credentials() === undefined)
            return;
        hydration ??= store.load().then((loaded) => {
            if (disposed)
                return;
            for (const [key, profile] of loaded) {
                saved.set(key, profile);
                if (!overrides.has(key))
                    overrides.set(key, profile);
            }
        });
        await hydration;
        hydrated = true;
    };
    const configFor = (req) => {
        const workspace = workspaceOf(req);
        return withOverride(config, workspace, overrides.get(runtimeKey(workspace)));
    };
    const runtimeFor = (req) => {
        return prismaRuntime(configFor(req));
    };
    const disposers = [
        ctx.webServer.register({ kind: 'exact', path: ROUTE_STATE, handler: async (req, res) => {
                if (req.method !== 'GET' && req.method !== 'HEAD') {
                    sendJson(res, 405, { error: 'Prisma state reads require GET', code: 'method-not-allowed' });
                    return;
                }
                if (!requestAllowed(req, expectedPort)) {
                    sendJson(res, 403, { error: 'Prisma request authority rejected', code: 'forbidden' });
                    return;
                }
                try {
                    await ready();
                    const runtime = runtimeFor(req);
                    sendJson(res, 200, await runtime.refresh());
                }
                catch (cause) {
                    failure(res, cause);
                }
            } }),
        ctx.webServer.register({ kind: 'exact', path: ROUTE_START, handler: async (req, res) => {
                if (req.method !== 'POST' || !mutationAllowed(req, expectedPort)) {
                    sendJson(res, 403, { error: 'Starting Prisma requires a local same-origin POST', code: 'forbidden' });
                    return;
                }
                try {
                    await ready();
                    const runtime = runtimeFor(req);
                    const state = await runtime.start();
                    const response = { ok: state.status === 'ready', state };
                    sendJson(res, response.ok ? 200 : 503, response);
                }
                catch (cause) {
                    failure(res, cause);
                }
            } }),
        ctx.webServer.register({ kind: 'exact', path: ROUTE_STOP, handler: async (req, res) => {
                if (req.method !== 'POST' || !mutationAllowed(req, expectedPort)) {
                    sendJson(res, 403, { error: 'Stopping Prisma requires a local same-origin POST', code: 'forbidden' });
                    return;
                }
                try {
                    await ready();
                    const runtime = runtimeFor(req);
                    const state = await runtime.stop();
                    const response = { ok: true, state };
                    sendJson(res, 200, response);
                }
                catch (cause) {
                    failure(res, cause);
                }
            } }),
        ctx.webServer.register({ kind: 'exact', path: ROUTE_SSH, handler: async (req, res) => {
                if (req.method !== 'GET' && req.method !== 'POST') {
                    sendJson(res, 405, { error: 'SSH settings require GET or POST', code: 'method-not-allowed' });
                    return;
                }
                if (req.method === 'GET' && !requestAllowed(req, expectedPort)) {
                    sendJson(res, 403, { error: 'Prisma request authority rejected', code: 'forbidden' });
                    return;
                }
                if (req.method === 'POST' && !mutationAllowed(req, expectedPort)) {
                    sendJson(res, 403, { error: 'Connecting SSH requires a local same-origin POST', code: 'forbidden' });
                    return;
                }
                try {
                    await ready();
                    const workspace = workspaceOf(req);
                    const key = runtimeKey(workspace);
                    if (req.method === 'GET') {
                        const runtime = runtimeFor(req);
                        sendJson(res, 200, settingsFor(configFor(req), overrides.get(key) ?? saved.get(key), saved.has(key), runtime.snapshot()));
                        return;
                    }
                    const request = connectionRequest(await readJson(req));
                    const current = runtimeFor(req);
                    await current.stop();
                    releasePrismaRuntime(current);
                    const previous = overrides.get(key);
                    const next = overrideFor(request, config, previous ?? saved.get(key));
                    overrides.set(key, next);
                    const runtime = prismaRuntime(configFor(req));
                    const state = await runtime.start();
                    if (state.status !== 'ready') {
                        if (previous === undefined)
                            overrides.delete(key);
                        else
                            overrides.set(key, previous);
                        releasePrismaRuntime(runtime);
                    }
                    else if (request.remember === false) {
                        if (await store.remove(key))
                            saved.delete(key);
                    }
                    else if (await store.save(key, next)) {
                        saved.set(key, next);
                    }
                    const response = { ok: state.status === 'ready', state };
                    sendJson(res, response.ok ? 200 : 503, response);
                }
                catch (cause) {
                    failure(res, cause);
                }
            } }),
        ctx.webServer.register({ kind: 'exact', path: ROUTE_SSH_DISCONNECT, handler: async (req, res) => {
                if (req.method !== 'POST' || !mutationAllowed(req, expectedPort)) {
                    sendJson(res, 403, { error: 'Disconnecting SSH requires a local same-origin POST', code: 'forbidden' });
                    return;
                }
                try {
                    await ready();
                    const workspace = workspaceOf(req);
                    const current = runtimeFor(req);
                    const state = await current.stop();
                    overrides.delete(runtimeKey(workspace));
                    releasePrismaRuntime(current);
                    const response = { ok: true, state };
                    sendJson(res, 200, response);
                }
                catch (cause) {
                    failure(res, cause);
                }
            } }),
        ctx.webServer.register({ kind: 'exact', path: ROUTE_SSH_FORGET, handler: async (req, res) => {
                if (req.method !== 'POST' || !mutationAllowed(req, expectedPort)) {
                    sendJson(res, 403, { error: 'Forgetting SSH settings requires a local same-origin POST', code: 'forbidden' });
                    return;
                }
                try {
                    await ready();
                    const workspace = workspaceOf(req);
                    const key = runtimeKey(workspace);
                    const current = runtimeFor(req);
                    const state = await current.stop();
                    if (!await store.remove(key)) {
                        throw new PrismaRuntimeError('ssh-forget-failed', 'The saved SSH profile could not be removed from the credential store.');
                    }
                    overrides.delete(key);
                    saved.delete(key);
                    releasePrismaRuntime(current);
                    const response = { ok: true, state };
                    sendJson(res, 200, response);
                }
                catch (cause) {
                    failure(res, cause);
                }
            } }),
    ];
    return () => {
        disposed = true;
        for (const dispose of disposers)
            dispose();
        void stopAllPrismaRuntimes();
    };
}
