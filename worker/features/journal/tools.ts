import { z } from "zod"
import { run, type RegisterTools } from "../../lib/mcp"
import { NotePath } from "./schema"
import { appendToNote, backlinks, listNotes, listRevisions, moveNote, readNote, readRevision, restoreRevision, searchNotes, writeNote } from "./service"

export const journalTools: RegisterTools = (server, ctx) => {
    server.registerTool("search_notes", {
        description: "Full-text search across all journal notes. Returns paths and matching snippets, best first.",
        inputSchema: z.object({ query: z.string().min(1).describe("Words to search for"), limit: z.number().int().min(1).max(50).optional() }),
        annotations: { readOnlyHint: true },
    }, ({ query, limit }) => run(() => searchNotes(ctx, query, limit)))

    server.registerTool("list_notes", {
        description: "List note paths, newest first. Diary entries are diary/YYYY-MM-DD.md.",
        inputSchema: z.object({ prefix: z.string().optional().describe("Only paths starting with this, e.g. \"diary/2026-12\"") }),
        annotations: { readOnlyHint: true },
    }, ({ prefix }) => run(() => listNotes(ctx, prefix)))

    server.registerTool("read_note", {
        description: "Read a note's Markdown. A missing note returns exists: false (diary notes come back as a dated template).",
        inputSchema: z.object({ path: NotePath }),
        annotations: { readOnlyHint: true },
    }, ({ path }) => run(() => readNote(ctx, path)))

    server.registerTool("write_note", {
        description: "Create or replace a whole note. Prefer append_to_note for adding to a note. Pass if_updated_at from read_note to avoid overwriting edits made since.",
        inputSchema: z.object({ path: NotePath, content: z.string().max(2_000_000), if_updated_at: z.number().optional() }),
        annotations: { destructiveHint: true, idempotentHint: true },
    }, ({ path, content, if_updated_at }) => run(() => writeNote(ctx, path, content, "agent", if_updated_at)))

    server.registerTool("append_to_note", {
        description: "Add text to the end of a note (creating it if needed), on a new line.",
        inputSchema: z.object({ path: NotePath, text: z.string().min(1).max(200_000) }),
    }, ({ path, text }) => run(() => appendToNote(ctx, path, text, "agent")))

    server.registerTool("move_note", {
        description: "Move or rename a note, keeping its history. [[Wiki links]] that would break are updated, and the notes they are in are listed in links_updated_in. Fails if a different note is already at the new path; if that note has the same text, only the old copy is removed.",
        inputSchema: z.object({ from: NotePath.describe("Where the note is now, e.g. \"ideas.md\""), to: NotePath.describe("Its new path, e.g. \"notes/ideas.md\"") }),
        annotations: { destructiveHint: true },
    }, ({ from, to }) => run(() => moveNote(ctx, from, to, "agent")))

    server.registerTool("note_backlinks", {
        description: "Notes that link to this note with [[wiki links]].",
        inputSchema: z.object({ path: NotePath }),
        annotations: { readOnlyHint: true },
    }, ({ path }) => run(() => backlinks(ctx, path)))

    server.registerTool("note_history", {
        description: "Earlier versions of a note (id, time, who saved it). Read one with read_note_revision.",
        inputSchema: z.object({ path: NotePath }),
        annotations: { readOnlyHint: true },
    }, ({ path }) => run(() => listRevisions(ctx, path)))

    server.registerTool("read_note_revision", {
        description: "Read an earlier version of a note.",
        inputSchema: z.object({ path: NotePath, id: z.number().int() }),
        annotations: { readOnlyHint: true },
    }, ({ path, id }) => run(() => readRevision(ctx, path, id)))

    server.registerTool("restore_note_revision", {
        description: "Put an earlier version of a note back (the current text is kept in history).",
        inputSchema: z.object({ path: NotePath, id: z.number().int() }),
    }, ({ path, id }) => run(() => restoreRevision(ctx, path, id, "agent")))
}
