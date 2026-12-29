import { and, asc, desc, eq, gte, like, lt } from "drizzle-orm"
import { NOTES_FOLDER, linkNames, linkResolver, replaceLinkNames } from "../../../shared/links"
import { mergeText, normalizeNewlines } from "../../../shared/merge"
import { dayTitle, isDay } from "../../../shared/time"
import { PREFIX_END } from "../../db"
import { noteRevisions, notes } from "../../db/schema"
import { AppError, type Ctx } from "../../lib/context"
import { NotePath, type Backlink, type MissingNote, type Note, type NoteGraph, type NoteSource, type NoteSummary, type Revision, type SearchHit } from "./schema"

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

/**
 * Moves or renames a note, with its history. Links that would stop reaching the note they
 * mean are rewritten to its full path; the paths of those notes are returned.
 * A note already at `to` is only accepted if it has the same text, as when it was copied there.
 */
export function moveNote(ctx: Ctx, from: string, to: string, source: NoteSource = "web"): { note: Note; links_updated_in: string[] } {
    checkPath(to)
    const current = readNote(ctx, from)
    if (!current.exists) throw new AppError("That note doesn't exist.", 404)
    if (from === to) throw new AppError("The note is already there.", 400)
    const target = readNote(ctx, to)
    if (target.exists && target.content !== current.content) throw new AppError(`There is already a different note at ${to}.`, 409)

    const allPaths = () => listNotes(ctx).map(note => note.path)
    const before = linkResolver(allPaths())
    if (target.exists) ctx.db.delete(notes).where(eq(notes.path, from)).run()
    else ctx.db.update(notes).set({ path: to }).where(eq(notes.path, from)).run()
    ctx.db.update(noteRevisions).set({ path: to }).where(eq(noteRevisions.path, from)).run()
    const after = linkResolver(allPaths())

    const updated: string[] = []
    const linking = ctx.db.select({ path: notes.path, content: notes.content }).from(notes)
        .where(like(notes.content, "%[[%")).orderBy(asc(notes.path)).all()
    for (const row of linking) {
        // The moved note's own links were written in its old folder.
        const oldPath = row.path === to && !target.exists ? from : row.path
        const content = replaceLinkNames(row.content, name => {
            const old = before(name, oldPath)
            const meant = old.path === from ? to : old.path
            if (!old.exists || after(name, row.path).path === meant) return name
            const fullPath = meant.replace(/\.md$/, "")
            // A top-level note can't be linked from a folder that has a note with the same name.
            return after(fullPath, row.path).path === meant ? fullPath : name
        })
        if (content === row.content) continue
        writeNote(ctx, row.path, content, source)
        updated.push(row.path)
    }
    return { note: readNote(ctx, to), links_updated_in: updated }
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

/** "notes/reading_list.md" → "reading list" */
const nameFromPath = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/, "").replaceAll("_", " ")

type Link = { from: string; to: string; name: string; exists: boolean }

/** Every [[wiki link]] between two different notes, including links to notes that don't exist yet. */
function allLinks(ctx: Ctx): Link[] {
    const resolve = linkResolver(ctx.db.select({ path: notes.path }).from(notes).all().map(row => row.path))
    const rows = ctx.db.select({ path: notes.path, content: notes.content }).from(notes)
        .where(like(notes.content, "%[[%")).orderBy(asc(notes.path)).all()
    return rows.flatMap(row => {
        const links = new Map<string, Link>()
        for (const name of linkNames(row.content)) {
            const { path, exists } = resolve(name, row.path)
            if (path === row.path || links.has(path) || !NotePath.safeParse(path).success) continue
            links.set(path, { from: row.path, to: path, name: name.trim(), exists })
        }
        return [...links.values()]
    })
}

/** Notes that link to `path`, which may be a note that doesn't exist yet. */
export function backlinks(ctx: Ctx, path: string): Backlink[] {
    return allLinks(ctx).filter(link => link.to === path).map(({ from }) => {
        const note = readNote(ctx, from)
        const title = note.content.match(/^#[ \t]+(.*\S)/m)?.[1] ?? nameFromPath(from)
        return { path: from, title, updated_at: note.updated_at }
    })
}

/** Notes that notes under `prefix` link to but nobody has written yet, by name. */
export function missingNotes(ctx: Ctx, prefix = ""): MissingNote[] {
    const missing = new Map<string, MissingNote>()
    for (const link of allLinks(ctx)) {
        if (link.exists || !link.from.startsWith(prefix)) continue
        const known = missing.get(link.to)
        if (known) known.linked_from.push(link.from)
        else missing.set(link.to, { path: link.to, name: link.name, linked_from: [link.from] })
    }
    return [...missing.values()].sort((a, b) => a.name.localeCompare(b.name))
}

/** The map around a note: everything connected to it, nearest first, up to `limit` notes. */
export function noteGraph(ctx: Ctx, path: string, limit = 150): NoteGraph {
    const links = allLinks(ctx)
    const neighbours = new Map<string, string[]>()
    const connect = (a: string, b: string) => neighbours.set(a, [...neighbours.get(a) ?? [], b])
    for (const link of links) {
        connect(link.from, link.to)
        connect(link.to, link.from)
    }
    const found = new Set([path])
    // A Set visits items added while looping, so this walks outwards from the note.
    for (const current of found) {
        for (const next of neighbours.get(current) ?? []) if (found.size < limit) found.add(next)
    }
    return graphOf(ctx, found, links)
}

/** Everything in notes/, linked or not, and the notes that are linked there but not written yet. */
export function fullGraph(ctx: Ctx): NoteGraph {
    const links = allLinks(ctx).filter(link => link.from.startsWith(NOTES_FOLDER) && link.to.startsWith(NOTES_FOLDER))
    const found = new Set(listNotes(ctx, NOTES_FOLDER).map(note => note.path))
    for (const link of links) found.add(link.to)
    return graphOf(ctx, found, links)
}

function graphOf(ctx: Ctx, found: Set<string>, links: Link[]): NoteGraph {
    const existing = new Set(listNotes(ctx).map(note => note.path))
    const names = new Map(links.filter(link => !link.exists).map(link => [link.to, link.name]))
    return {
        nodes: [...found].map(note => ({ path: note, name: names.get(note) ?? nameFromPath(note), exists: existing.has(note) })),
        links: links.filter(link => found.has(link.from) && found.has(link.to)).map(({ from, to }) => ({ from, to })),
    }
}
