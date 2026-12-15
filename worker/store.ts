import { DurableObject } from "cloudflare:workers"
import { app } from "./app"
import type { Ctx } from "./lib/context"
import { KV } from "./lib/kv"
import { openDatabase } from "./db"

/**
 * All of Gale's state lives in this one Durable Object (one instance, "gale").
 * Its SQLite API is synchronous, so services read and write without await.
 */
export class GaleStore extends DurableObject<Env> {
    private readonly gale: Ctx

    constructor(state: DurableObjectState, env: Env) {
        super(state, env)
        const db = openDatabase(state.storage)
        this.gale = {
            kv: new KV(db),
            db,
            sql: state.storage.sql,
            env,
            // R2 is optional until the FILES binding is added to cloudflare.config.ts.
            files: (env as { FILES?: R2Bucket }).FILES,
            fetch: (input, init) => fetch(input, init),
            now: () => new Date(),
            timeZone: env.TIME_ZONE,
            versions: {},
        }
    }

    override fetch(request: Request) {
        return app.fetch(request, { ctx: this.gale })
    }
}
