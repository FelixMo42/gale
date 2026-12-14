import { and, asc, eq, gte, lt } from "drizzle-orm"
import { PREFIX_END, type DB } from "../db"
import { variables } from "../db/schema"

/**
 * JSON key/value store on the `variables` table: settings, caches, tokens.
 * Synchronous, like everything on Durable Object SQLite.
 */
export class KV {
    constructor(private db: DB) {}

    get<T>(name: string): T | undefined {
        const row = this.db.select({ value: variables.value }).from(variables).where(eq(variables.name, name)).get()
        return row ? JSON.parse(row.value) as T : undefined
    }

    set<T>(name: string, value: T): T {
        const row = { name, value: JSON.stringify(value), updatedAt: Date.now() }
        this.db.insert(variables).values(row).onConflictDoUpdate({ target: variables.name, set: row }).run()
        return value
    }

    delete(name: string) {
        this.db.delete(variables).where(eq(variables.name, name)).run()
    }

    /** All keys starting with `prefix`, e.g. every pending OAuth state. */
    list<T>(prefix: string): { name: string; value: T }[] {
        return this.db.select().from(variables)
            .where(and(gte(variables.name, prefix), lt(variables.name, prefix + PREFIX_END)))
            .orderBy(asc(variables.name)).all()
            .map(row => ({ name: row.name, value: JSON.parse(row.value) as T }))
    }
}
