import type { DB } from "../db"
import type { KV } from "./kv"
import { dayInZone, type Day } from "../../shared/time"

/**
 * Everything a feature service needs. Services take a Ctx instead of reaching
 * for globals, so tests can pass a fake `fetch` and a fixed clock.
 */
export type Ctx = {
    kv: KV
    /** Drizzle over the Durable Object SQLite (schema in worker/db/schema.ts). */
    db: DB
    /** Raw SQLite, for what Drizzle can't express (full-text search). */
    sql: SqlStorage
    env: Env
    files?: R2Bucket
    /** Workers AI (transcription). Missing when the AI binding isn't configured. */
    ai?: Ai
    /**
     * Asks for background work (worker/lib/background.ts) to run in `delayMs`, without
     * keeping the current request waiting. Uses the Durable Object's alarm.
     */
    wake: (delayMs?: number) => Promise<void>
    fetch: typeof fetch
    now: () => Date
    timeZone: string
    /**
     * In-memory counters that live as long as the Durable Object instance.
     * Used to stop a slow background refresh from overwriting a newer edit.
     */
    versions: Record<string, number>
}

export function today(ctx: Ctx): Day {
    return dayInZone(ctx.now(), ctx.timeZone)
}

export function bump(ctx: Ctx, name: string) {
    ctx.versions[name] = (ctx.versions[name] ?? 0) + 1
}

export function version(ctx: Ctx, name: string) {
    return ctx.versions[name] ?? 0
}

/** An error whose message is safe and useful to show the user. */
export class AppError extends Error {
    constructor(message: string, public status: 400 | 401 | 403 | 404 | 409 | 422 | 502 | 503 = 400) {
        super(message)
    }
}
