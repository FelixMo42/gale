import { Hono } from "hono"
import { z } from "zod"
import { validate, type AppEnv } from "../../lib/hono"
import { AppendNote, WriteNote } from "./schema"
import {
    appendToNote, backlinks, checkPath, deleteNote, fullGraph, listNotes, listRevisions, mergeNote, missingNotes, noteGraph, readNote, readRevision,
    restoreRevision, searchNotes, writeNote,
} from "./service"

/** Note paths contain slashes, so they travel as a query parameter: /notes/note?path=diary/2026-12-14.md */
const PathQuery = z.object({ path: z.string() })

export const journalApi = new Hono<AppEnv>()
    .get("/", validate("query", z.object({ prefix: z.string().optional() })), c =>
        c.json({ notes: listNotes(c.env.ctx, c.req.valid("query").prefix) }))
    .get("/search", validate("query", z.object({ q: z.string() })), c =>
        c.json({ hits: searchNotes(c.env.ctx, c.req.valid("query").q) }))
    .get("/note", validate("query", PathQuery), c => c.json(readNote(c.env.ctx, c.req.valid("query").path)))
    .put("/note", validate("query", PathQuery), validate("json", WriteNote), c => {
        const { content, source, if_updated_at, base_content } = c.req.valid("json")
        const path = checkPath(c.req.valid("query").path)
        return c.json(base_content === undefined
            ? writeNote(c.env.ctx, path, content, source, if_updated_at)
            : mergeNote(c.env.ctx, path, content, base_content, source))
    })
    .post("/note/append", validate("query", PathQuery), validate("json", AppendNote), c => {
        const { text, source } = c.req.valid("json")
        return c.json(appendToNote(c.env.ctx, c.req.valid("query").path, text, source))
    })
    .delete("/note", validate("query", PathQuery), c => {
        deleteNote(c.env.ctx, c.req.valid("query").path)
        return c.json({ deleted: true })
    })
    .get("/backlinks", validate("query", PathQuery), c =>
        c.json({ notes: backlinks(c.env.ctx, checkPath(c.req.valid("query").path)) }))
    .get("/missing", validate("query", z.object({ prefix: z.string().optional() })), c =>
        c.json({ notes: missingNotes(c.env.ctx, c.req.valid("query").prefix) }))
    .get("/graph", validate("query", PathQuery.partial()), c => {
        const { path } = c.req.valid("query")
        return c.json(path === undefined ? fullGraph(c.env.ctx) : noteGraph(c.env.ctx, checkPath(path)))
    })
    .get("/revisions", validate("query", PathQuery), c =>
        c.json({ revisions: listRevisions(c.env.ctx, c.req.valid("query").path) }))
    .get("/revisions/:id", validate("query", PathQuery), c =>
        c.json(readRevision(c.env.ctx, c.req.valid("query").path, Number(c.req.param("id")))))
    .post("/revisions/:id/restore", validate("query", PathQuery), c =>
        c.json(restoreRevision(c.env.ctx, c.req.valid("query").path, Number(c.req.param("id")))))
