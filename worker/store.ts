import { DurableObject } from "cloudflare:workers"
import { app } from "./app"
import type { Ctx } from "./lib/context"
import { KV } from "./lib/kv"
import { migrateJournal } from "./features/journal/service"

/**
 * All of Gale's state lives in this one Durable Object (one instance, "gale").
 * Its SQLite API is synchronous, so services read and write without await.
 */
export class GaleStore extends DurableObject<Env> {
    private readonly gale: Ctx

    constructor(state: DurableObjectState, env: Env) {
        super(state, env)
        const sql = state.storage.sql
        migrateJournal(sql)
        this.gale = {
            kv: new KV(sql),
            sql,
            env,
            files: env.FILES,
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
