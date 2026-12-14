/**
 * Small JSON key/value store on top of the Durable Object's SQLite.
 * Same shape as the old bun:sqlite `variables` table, and still synchronous.
 */
export class KV {
    constructor(private sql: SqlStorage) {
        sql.exec(`CREATE TABLE IF NOT EXISTS variables (
            name TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL DEFAULT 0
        )`)
    }

    get<T>(name: string): T | undefined {
        const row = this.sql.exec<{ value: string }>("SELECT value FROM variables WHERE name = ?", name).toArray()[0]
        return row ? JSON.parse(row.value) as T : undefined
    }

    set<T>(name: string, value: T): T {
        this.sql.exec(
            "INSERT OR REPLACE INTO variables (name, value, updated_at) VALUES (?, ?, ?)",
            name, JSON.stringify(value), Date.now(),
        )
        return value
    }

    delete(name: string) {
        this.sql.exec("DELETE FROM variables WHERE name = ?", name)
    }

    /** All keys starting with `prefix`, for listing things like habit days. */
    list<T>(prefix: string): { name: string; value: T }[] {
        return this.sql.exec<{ name: string; value: string }>(
            "SELECT name, value FROM variables WHERE name >= ? AND name < ? ORDER BY name", prefix, prefix + "￿",
        ).toArray().map(row => ({ name: row.name, value: JSON.parse(row.value) as T }))
    }
}
