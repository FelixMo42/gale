import { and, asc, desc, eq, gte, like, lt, ne } from "drizzle-orm"
import { mergeText, normalizeNewlines } from "../../../shared/merge"
import { dayTitle, isDay } from "../../../shared/time"
import { PREFIX_END } from "../../db"
import { noteRevisions, notes } from "../../db/schema"
import { AppError, type Ctx } from "../../lib/context"
import { NotePath, type Note, type NoteSource, type NoteSummary, type Revision, type SearchHit } from "./schema"

/** Previous versions are kept when a note is overwritten, at most once per this window per source. */
const REVISION_WINDOW_MS = 10 * 60 * 1000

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
    const row = ctx.db.select().from(notes).where(eq(notes.path, path)).get()
    return row
        ? { path, content: row.content, updated_at: row.updatedAt, exists: true }
        : { path, content: template(path), updated_at: 0, exists: false }
}

export function listNotes(ctx: Ctx, prefix = ""): NoteSummary[] {
    return ctx.db.select({ path: notes.path, updated_at: notes.updatedAt }).from(notes)
        .where(and(gte(notes.path, prefix), lt(notes.path, prefix + PREFIX_END)))
        .orderBy(asc(notes.path)).all()
}

function keepRevision(ctx: Ctx, path: string, content: string, source: NoteSource) {
    ctx.db.insert(noteRevisions).values({ path, content, savedAt: ctx.now().getTime(), source }).run()
}

/** Keeps `previous` unless the same source already saved a revision within the window. */
function maybeKeepRevision(ctx: Ctx, path: string, previous: string, source: NoteSource) {
    const last = ctx.db.select({ savedAt: noteRevisions.savedAt, source: noteRevisions.source }).from(noteRevisions)
        .where(eq(noteRevisions.path, path)).orderBy(desc(noteRevisions.id)).limit(1).get()
    if (last && last.source === source && ctx.now().getTime() - last.savedAt < REVISION_WINDOW_MS) return
    keepRevision(ctx, path, previous, source)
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
        maybeKeepRevision(ctx, path, current.content, source)
        ctx.db.update(notes).set({ content, updatedAt: now }).where(eq(notes.path, path)).run()
    } else {
        ctx.db.insert(notes).values({ path, content, createdAt: now, updatedAt: now }).run()
    }
    return { path, content, updated_at: now, exists: true }
}

/**
 * Saves an edit that started from `base`. If someone else changed the note meanwhile, both edits
 * are merged, and their version is always kept as a revision.
 */
export function mergeNote(ctx: Ctx, path: string, content: string, base: string, source: NoteSource = "web"): Note {
    const current = readNote(ctx, path)
    const theirs = normalizeNewlines(current.content)
    const start = normalizeNewlines(base)
    const mine = normalizeNewlines(content)
    if (!current.exists || theirs === start) return writeNote(ctx, path, mine, source)
    const merged = mergeText(start, mine, theirs)
    if (merged !== theirs) keepRevision(ctx, path, current.content, source)
    return writeNote(ctx, path, merged, source)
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
    keepRevision(ctx, path, current.content, source)
    ctx.db.delete(notes).where(eq(notes.path, path)).run()
}

export function listRevisions(ctx: Ctx, path: string): Revision[] {
    checkPath(path)
    return ctx.db.select().from(noteRevisions).where(eq(noteRevisions.path, path))
        .orderBy(desc(noteRevisions.id)).limit(100).all()
        .map(row => ({ id: row.id, path: row.path, saved_at: row.savedAt, source: row.source, length: row.content.length }))
}

export function readRevision(ctx: Ctx, path: string, id: number) {
    const row = ctx.db.select().from(noteRevisions).where(and(eq(noteRevisions.path, path), eq(noteRevisions.id, id))).get()
    if (!row) throw new AppError("That revision doesn't exist.", 404)
    return { content: row.content, saved_at: row.savedAt, source: row.source }
}

/** Puts an old version back. The current content is kept as a revision first. */
export function restoreRevision(ctx: Ctx, path: string, id: number, source: NoteSource = "web"): Note {
    const revision = readRevision(ctx, path, id)
    const current = readNote(ctx, path)
    if (current.exists) keepRevision(ctx, path, current.content, source)
    return writeNote(ctx, path, revision.content, source)
}

/** Full-text search over note contents and paths (raw SQL: FTS5 isn't in Drizzle). Every word must match (prefix match on the last word). */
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
    const rows = ctx.db.select().from(notes).where(and(ne(notes.path, path), like(notes.content, "%[[%"))).all()
    return rows.filter(row => [...row.content.matchAll(/\[\[([^\]]+)\]\]/g)].some(([, link]) => {
        const target = link!.replaceAll(" ", "_").toLowerCase()
        return target === name || target === last
    })).map(row => ({ path: row.path, updated_at: row.updatedAt }))
}
