/** Only loopback peers on the Host's own origin may drive the local Prisma process. */
import type { IncomingMessage } from 'node:http';
export interface PrismaRequestContext {
    readonly remoteAddress: string | undefined;
    readonly origin: string | undefined;
    readonly host: string | undefined;
    readonly secFetchSite?: string | undefined;
    readonly expectedPort: number;
}
/** A same-origin read from this machine. */
export declare function requestAllowed(req: IncomingMessage, expectedPort: number | undefined): boolean;
/** A same-origin mutation from this machine: loopback Host plus a matching Origin. */
export declare function mutationAllowed(req: IncomingMessage, expectedPort: number | undefined): boolean;
