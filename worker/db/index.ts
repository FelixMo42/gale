import { drizzle, type DrizzleSqliteDODatabase } from "drizzle-orm/durable-sqlite"
import { migrate } from "drizzle-orm/durable-sqlite/migrator"
import migrations from "./migrations/migrations.js"
import * as schema from "./schema"

export type DB = DrizzleSqliteDODatabase<typeof schema>

/** Opens the Durable Object's SQLite with Drizzle and applies any pending migrations. */
export function openDatabase(storage: DurableObjectStorage): DB {
    const db = drizzle(storage, { schema })
    // The migrator runs synchronously inside a transaction.
    void migrate(db, migrations)
    return db
}

export { schema }

/** Upper bound for "starts with" range queries: prefix <= x < prefix + PREFIX_END. */
export const PREFIX_END = String.fromCharCode(0xffff)
