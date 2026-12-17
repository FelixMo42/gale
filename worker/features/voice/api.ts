import { Hono } from "hono"
import { z } from "zod"
import { validate, type AppEnv } from "../../lib/hono"
import { ListVoiceQuery, UpdateVoiceNote, UploadVoiceQuery } from "./schema"
import { deleteVoiceNote, getVoiceNote, listVoiceNotes, retryTranscription, saveVoiceNote, searchVoiceNotes, updateVoiceNote } from "./service"

const IdParam = z.object({ id: z.string() })

/**
 * Mounted at /api/v1/voice. Upload a recording with the raw audio as the body:
 * POST /voice?duration_ms=42000 with Content-Type audio/webm. It answers at once;
 * transcription happens in the background.
 */
export const voiceApi = new Hono<AppEnv>()
    .get("/", validate("query", ListVoiceQuery), c => {
        const { limit, before, status, unprocessed } = c.req.valid("query")
        return c.json({ notes: listVoiceNotes(c.env.ctx, { limit, before, status, unprocessed: unprocessed === "true" }) })
    })
    .get("/search", validate("query", z.object({ q: z.string() })), c =>
        c.json({ hits: searchVoiceNotes(c.env.ctx, c.req.valid("query").q) }))
    .post("/", validate("query", UploadVoiceQuery), async c => {
        const { duration_ms, recorded_at } = c.req.valid("query")
        const note = await saveVoiceNote(c.env.ctx, new Uint8Array(await c.req.arrayBuffer()), {
            contentType: c.req.header("content-type"), durationMs: duration_ms, recordedAt: recorded_at,
        })
        await c.env.ctx.wake()
        return c.json(note, 201)
    })
    .get("/:id", validate("param", IdParam), c => c.json(getVoiceNote(c.env.ctx, c.req.valid("param").id)))
    .patch("/:id", validate("param", IdParam), validate("json", UpdateVoiceNote), c =>
        c.json(updateVoiceNote(c.env.ctx, c.req.valid("param").id, c.req.valid("json"))))
    .post("/:id/retry", validate("param", IdParam), async c => {
        const note = retryTranscription(c.env.ctx, c.req.valid("param").id)
        await c.env.ctx.wake()
        return c.json(note)
    })
    .delete("/:id", validate("param", IdParam), async c => {
        await deleteVoiceNote(c.env.ctx, c.req.valid("param").id)
        return c.json({ deleted: true })
    })
