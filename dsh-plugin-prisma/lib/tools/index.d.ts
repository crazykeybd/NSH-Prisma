/**
 * Prisma tools for the `prisma` Agent preset.
 *
 * Every tool goes through the runtime, so it starts a local Prisma on first use
 * or attaches to the configured remote server, then speaks the same REST API the
 * Web UI uses. Failures return a structured `{ ok: false }` value instead of
 * throwing a bare error, keeping the model able to recover and explain what
 * happened.
 */
import type { Context } from '@deepseek-ai/cordis';
export declare const name = "prisma-tools";
export declare const inject: string[];
/**
 * Register the Prisma tool set in the calling scope.
 * @param ctx - Agent/preset context carrying `ctx.tools`.
 */
export declare function apply(ctx: Context): void;
