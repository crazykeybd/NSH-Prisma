/** JSON responses for the Prisma integration's Host routes. */
import type { ServerResponse } from 'node:http';
export declare function sendJson(res: ServerResponse, status: number, value: unknown): void;
