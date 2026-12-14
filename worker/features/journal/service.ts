import { dayTitle, isDay } from "../../../shared/time"
import { AppError, type Ctx } from "../../lib/context"
import { NotePath, type Note, type NoteSource, type NoteSummary, type Revision, type SearchHit } from "./schema"

/** Previous versions are kept when a note is overwritten, at most once per this window per source. */
const REVISION_WINDOW_MS = 10 * 60 * 1000

export function migrateJournal(sql: SqlStorage) {
    sql.exec(`
        CREATE TABLE IF NOT EXISTS notes (
            path TEXT PRIMARY KEY,
            content TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS note_revisions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT NOT NULL,
            content TEXT NOT NULL,
            saved_at INTEGER NOT NULL,
            source TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS note_revisions_path ON note_revisions (path, id);
        CREATE VIRTUAL TABLE IF NOT EXISTS notes_fts USING fts5(path, content, content='notes', content_rowid='rowid');
        CREATE TRIGGER IF NOT EXISTS notes_ai AFTER INSERT ON notes BEGIN
            INSERT INTO notes_fts (rowid, path, content) VALUES (new.rowid, new.path, new.content);
        END;
        CREATE TRIGGER IF NOT EXISTS notes_ad AFTER DELETE ON notes BEGIN
            INSERT INTO notes_fts (notes_fts, rowid, path, content) VALUES ('delete', old.rowid, old.path, old.content);
        END;
        CREATE TRIGGER IF NOT EXISTS notes_au AFTER UPDATE ON notes BEGIN
            INSERT INTO notes_fts (notes_fts, rowid, path, content) VALUES ('delete', old.rowid, old.path, old.content);
            INSERT INTO notes_fts (rowid, path, content) VALUES (new.rowid, new.path, new.content);
        END;
    `)
}

export function checkPath(path: string): string {
    const result = NotePath.safeParse(path)
    if (!result.success) throw new AppError(result.error.issues[0]?.message ?? "Invalid note path.", 400)
    return result.data
}

/** What a missing note starts with: diary notes get a dated heading. */
export function template(path: string) {
    const day = path.match(/^diary\/(\d{4}-\d{2}-\d{2})\.md$/)?.[1]
    return day && isDay(day) ? `# ${dayTitle(day)}\n\n` : ""
}

export function readNote(ctx: Ctx, path: string): Note {
    checkPath(path)
    const row = ctx.sql.exec<{ content: string; updated_at: number }>(
        "SELECT content, updated_at FROM notes WHERE path = ?", path).toArray()[0]
    return row
        ? { path, content: row.content, updated_at: row.updated_at, exists: true }
        : { path, content: template(path), updated_at: 0, exists: false }
}

export function listNotes(ctx: Ctx, prefix = ""): NoteSummary[] {
    return ctx.sql.exec<NoteSummary>(
        "SELECT path, updated_at FROM notes WHERE path >= ? AND path < ? ORDER BY path", prefix, prefix + "￿",
    ).toArray()
}

function saveRevision(ctx: Ctx, path: string, previous: string, source: NoteSource) {
    const last = ctx.sql.exec<{ saved_at: number; source: string }>(
        "SELECT saved_at, source FROM note_revisions WHERE path = ? ORDER BY id DESC LIMIT 1", path).toArray()[0]
    const now = ctx.now().getTime()
    if (last && last.source === source && now - last.saved_at < REVISION_WINDOW_MS) return
    ctx.sql.exec("INSERT INTO note_revisions (path, content, saved_at, source) VALUES (?, ?, ?, ?)", path, previous, now, source)
}

/** Replaces a note's content. The previous content is kept as a revision. */
export function writeNote(ctx: Ctx, path: string, content: string, source: NoteSource = "web", ifUpdatedAt?: number): Note {
    const current = readNote(ctx, path)
    if (ifUpdatedAt !== undefined && ifUpdatedAt !== current.updated_at) {
        throw new AppError("This note changed since you opened it. Reload it and try again.", 409)
    }
    if (current.exists && current.content === content) return current
    const now = ctx.now().getTime()
    if (current.exists) {
        saveRevision(ctx, path, current.content, source)
        ctx.sql.exec("UPDATE notes SET content = ?, updated_at = ? WHERE path = ?", content, now, path)
    } else {
        ctx.sql.exec("INSERT INTO notes (path, content, created_at, updated_at) VALUES (?, ?, ?, ?)", path, content, now, now)
    }
    return { path, content, updated_at: now, exists: true }
}

/** Adds text to the end of a note on a new line, creating the note if needed. */
export function appendToNote(ctx: Ctx, path: string, text: string, source: NoteSource = "agent"): Note {
    const current = readNote(ctx, path)
    const separator = current.content === "" || current.content.endsWith("\n") ? "" : "\n"
    return writeNote(ctx, path, current.content + separator + text, source)
}

export function deleteNote(ctx: Ctx, path: string, source: NoteSource = "web") {
    const current = readNote(ctx, path)
    if (!current.exists) throw new AppError("That note doesn't exist.", 404)
    ctx.sql.exec("INSERT INTO note_revisions (path, content, saved_at, source) VALUES (?, ?, ?, ?)", path, current.content, ctx.now().getTime(), source)
    ctx.sql.exec("DELETE FROM notes WHERE path = ?", path)
}

export function listRevisions(ctx: Ctx, path: string): Revision[] {
    checkPath(path)
    return ctx.sql.exec<Revision>(
        "SELECT id, path, saved_at, source, length(content) AS length FROM note_revisions WHERE path = ? ORDER BY id DESC LIMIT 100", path,
    ).toArray()
}

export function readRevision(ctx: Ctx, path: string, id: number) {
    const row = ctx.sql.exec<{ content: string; saved_at: number; source: string }>(
        "SELECT content, saved_at, source FROM note_revisions WHERE path = ? AND id = ?", path, id).toArray()[0]
    if (!row) throw new AppError("That revision doesn't exist.", 404)
    return row
}

/** Puts an old version back. The current content is kept as a revision first. */
export function restoreRevision(ctx: Ctx, path: string, id: number, source: NoteSource = "web"): Note {
    const revision = readRevision(ctx, path, id)
    const current = readNote(ctx, path)
    if (current.exists) {
        ctx.sql.exec("INSERT INTO note_revisions (path, content, saved_at, source) VALUES (?, ?, ?, ?)", path, current.content, ctx.now().getTime(), source)
    }
    return writeNote(ctx, path, revision.content, source)
}

/** Full-text search over note contents and paths. Every word must match (prefix match on the last word). */
export function searchNotes(ctx: Ctx, query: string, limit = 20): SearchHit[] {
    const words = query.match(/[\p{L}\p{N}_]+/gu) ?? []
    if (!words.length) return []
    const match = words.map((word, index) => `"${word}"${index === words.length - 1 ? "*" : ""}`).join(" ")
    return ctx.sql.exec<SearchHit>(
        `SELECT path, snippet(notes_fts, 1, '[', ']', '…', 12) AS snippet
         FROM notes_fts WHERE notes_fts MATCH ? ORDER BY rank LIMIT ?`, match, limit,
    ).toArray()
}

/** Notes that link to `path` with [[wiki links]] (matched the way the editor builds links). */
export function backlinks(ctx: Ctx, path: string): NoteSummary[] {
    const name = path.replace(/\.md$/, "").toLowerCase()
    const last = name.split("/").at(-1) ?? name
    const rows = ctx.sql.exec<{ path: string; content: string; updated_at: number }>(
        "SELECT path, content, updated_at FROM notes WHERE path != ? AND content LIKE '%[[%'", path).toArray()
    return rows.filter(row => [...row.content.matchAll(/\[\[([^\]]+)\]\]/g)].some(([, link]) => {
        const target = link!.replaceAll(" ", "_").toLowerCase()
        return target === name || target === last
    })).map(({ path, updated_at }) => ({ path, updated_at }))
}
