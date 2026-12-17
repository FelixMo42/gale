import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core"

/**
 * Gale's database: the Durable Object's SQLite. After changing this file run
 * `npm run db:generate` to create a migration in worker/db/migrations; it is
 * applied automatically when the Durable Object starts.
 *
 * Full-text search (notes_fts + triggers) lives in a hand-written migration,
 * because Drizzle can't describe FTS5 tables.
 */

/** JSON key/value settings and caches (tokens, task order, habit days, layouts…). */
export const variables = sqliteTable("variables", {
    name: text("name").primaryKey(),
    value: text("value").notNull(),
    updatedAt: integer("updated_at").notNull().default(0),
})

/** Journal notes, one row per markdown file. */
export const notes = sqliteTable("notes", {
    path: text("path").primaryKey(),
    content: text("content").notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
})

/** Earlier versions of notes, so any edit (yours or an agent's) can be undone. */
export const noteRevisions = sqliteTable("note_revisions", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    path: text("path").notNull(),
    content: text("content").notNull(),
    savedAt: integer("saved_at").notNull(),
    source: text("source").notNull(),
}, table => [index("note_revisions_path").on(table.path, table.id)])

/** Passkeys that can sign in to Gale (WebAuthn credentials). */
export const passkeys = sqliteTable("passkeys", {
    /** Credential id, base64url. */
    id: text("id").primaryKey(),
    /** COSE public key, base64url. */
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull(),
    /** JSON array of transports ("internal", "hybrid", …). */
    transports: text("transports").notNull().default("[]"),
    name: text("name").notNull(),
    createdAt: integer("created_at").notNull(),
    lastUsedAt: integer("last_used_at"),
})

/** Signed-in browsers. The cookie holds a random token; only its SHA-256 is stored. */
export const sessions = sqliteTable("sessions", {
    tokenHash: text("token_hash").primaryKey(),
    passkeyId: text("passkey_id").notNull(),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    userAgent: text("user_agent").notNull().default(""),
})

/**
 * Audio notes: recordings in R2 (`audioKey`), transcribed in the background by
 * Workers AI (see worker/features/voice). Searchable through voice_notes_fts.
 */
export const voiceNotes = sqliteTable("voice_notes", {
    id: text("id").primaryKey(),
    recordedAt: integer("recorded_at").notNull(),
    durationMs: integer("duration_ms").notNull().default(0),
    audioKey: text("audio_key").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    /** "pending" (waiting for transcription), "done" or "failed" (gave up; can be retried). */
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    /** When the background job may try transcribing again (ms since epoch). */
    nextAttemptAt: integer("next_attempt_at").notNull().default(0),
    error: text("error"),
    transcript: text("transcript"),
    language: text("language"),
    title: text("title"),
    /** Filled by later processing (an agent or a batch job): a short summary and tags. */
    summary: text("summary"),
    /** JSON array of strings. */
    tags: text("tags").notNull().default("[]"),
    /** When later processing (summaries, linking to projects) finished with this note; null = not yet. */
    processedAt: integer("processed_at"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
}, table => [
    index("voice_notes_recorded").on(table.recordedAt),
    index("voice_notes_status").on(table.status, table.nextAttemptAt),
])
