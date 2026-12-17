import { env, runInDurableObject } from "cloudflare:test"
import { exports } from "cloudflare:workers"
import type { Ctx } from "../lib/context"
import { KV } from "../lib/kv"
import { openDatabase } from "../db"
import { passkeys } from "../db/schema"
import { SESSION_COOKIE } from "../features/auth/api"
import { createSession } from "../features/auth/service"
import type { GaleStore } from "../store"

export type FakeFetch = (url: URL, init: RequestInit) => Response | Promise<Response>
/** Stands in for Workers AI: gets the model and its input, returns the model's answer (or throws). */
export type FakeAi = (model: string, input: Record<string, unknown>) => unknown

/**
 * Runs `fn` with a services context backed by a fresh Durable Object SQLite.
 * Google calls go to `fake` (default: fail the test), and the clock is fixed.
 */
export async function withCtx<T>(fn: (ctx: Ctx) => T | Promise<T>, options: { fake?: FakeFetch; now?: string; connected?: string[]; files?: boolean; ai?: FakeAi } = {}): Promise<T> {
    const stub = exports.GaleStore.get(exports.GaleStore.newUniqueId()) as DurableObjectStub<GaleStore>
    return runInDurableObject(stub, async (_instance, state) => {
        const sql = state.storage.sql
        const db = openDatabase(state.storage)
        const wakes: number[] = []
        let clock = new Date(options.now ?? "2026-12-14T20:00:00Z")
        const ctx: Ctx = {
            kv: new KV(db), db, sql, env: { ...env, GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" },
            fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(input instanceof Request ? input.url : String(input))
                if (!options.fake) throw new Error(`Unexpected fetch to ${url}`)
                return options.fake(url, init ?? {})
            }) as typeof fetch,
            now: () => clock,
            timeZone: "America/Los_Angeles",
            versions: {},
            files: options.files === false ? undefined : env.FILES,
            ai: options.ai && ({ run: async (model: string, input: Record<string, unknown>) => options.ai!(model, input) } as unknown as Ai),
            // Background work doesn't run by itself in tests: call it (e.g. transcribeNext) directly. wakes() lists the requests.
            wake: async (delayMs = 0) => { wakes.push(delayMs) },
        }
        if (options.connected) connectGoogle(ctx, options.connected)
        Object.defineProperty(ctx, "wakes", { value: wakes })
        Object.defineProperty(ctx, "setNow", { value: (iso: string) => { clock = new Date(iso) } })
        return fn(ctx)
    })
}

/** Pretend Google was connected with these scopes (tasks, calendar, gmail). */
export function connectGoogle(ctx: Ctx, scopes: string[]) {
    const urls: Record<string, string> = {
        tasks: "https://www.googleapis.com/auth/tasks",
        calendar: "https://www.googleapis.com/auth/calendar.events",
        gmail: "https://www.googleapis.com/auth/gmail.readonly",
    }
    ctx.kv.set("google.tasks.tokens", {
        access_token: "test-token", refresh_token: "refresh", expires_at: Date.parse("2100-01-01"),
        scope: scopes.map(s => urls[s]).join(" "),
    })
}

/** The delays (ms) services asked background work to run after, via ctx.wake(). */
export function wakes(ctx: Ctx): number[] {
    return (ctx as Ctx & { wakes: number[] }).wakes
}

export function setNow(ctx: Ctx, iso: string) {
    (ctx as Ctx & { setNow(iso: string): void }).setNow(iso)
}

/**
 * Signs in as if with a passkey, for API tests: returns headers carrying the session cookie.
 * (Real WebAuthn ceremonies are checked in the browser; see the auth tests.)
 */
export async function signIn(ctx: Ctx): Promise<Record<string, string>> {
    ctx.db.insert(passkeys).values({ id: "test-passkey", publicKey: "", counter: 0, name: "Test", createdAt: 0 }).onConflictDoNothing().run()
    return { Cookie: `${SESSION_COOKIE}=${await createSession(ctx, "test-passkey", "test")}` }
}
