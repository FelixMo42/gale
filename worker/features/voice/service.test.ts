import { describe, expect, it } from "vitest"
import { app } from "../../app"
import { runBackground } from "../../lib/background"
import { setNow, signIn, wakes, withCtx } from "../../test/helpers"
import { deleteVoiceNote, getVoiceNote, listVoiceNotes, retryTranscription, saveVoiceNote, searchVoiceNotes, transcribeNext, updateVoiceNote, WHISPER_MODEL } from "./service"

/** The first bytes of a WebM file (EBML header), which is what Android Chrome records. */
const WEBM = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 2, 3, 4])
const whisper = (text: string) => () => ({ text, transcription_info: { language: "en" } })

describe("audio notes", () => {
    it("stores a recording in R2 and transcribes it in the background", () => withCtx(async ctx => {
        const calls: [string, Record<string, unknown>][] = []
        const note = await saveVoiceNote(ctx, WEBM, { contentType: "audio/webm;codecs=opus", durationMs: 4200 })
        expect(note).toMatchObject({ status: "pending", transcript: null, duration_ms: 4200, mime_type: "audio/webm", day: "2026-12-14", processed_at: null })
        expect(note.audio_url).toBe(`/files/voice/${note.id}.webm`)
        const stored = await ctx.files!.get(`voice/${note.id}.webm`)
        expect(stored?.httpMetadata?.contentType).toBe("audio/webm")

        ctx.ai = { run: async (model: string, input: Record<string, unknown>) => {
            calls.push([model, input])
            return whisper(" Thinking about the garden project. ")()
        } } as unknown as Ai
        expect(await transcribeNext(ctx)).toBe(0)
        expect(await transcribeNext(ctx)).toBeNull()
        expect(calls).toHaveLength(1)
        expect(calls[0]![0]).toBe(WHISPER_MODEL)
        expect(atob(calls[0]![1].audio as string)).toBe(String.fromCharCode(...WEBM))
        expect(getVoiceNote(ctx, note.id)).toMatchObject({ status: "done", transcript: "Thinking about the garden project.", language: "en", error: null })
    }))

    it("retries failed transcriptions with backoff, then gives up until asked again", () => withCtx(async ctx => {
        let attempts = 0
        ctx.ai = { run: async () => { attempts++; throw new Error("model overloaded") } } as unknown as Ai
        const { id } = await saveVoiceNote(ctx, WEBM, { contentType: "audio/webm" })
        expect(await transcribeNext(ctx)).toBe(0)
        expect(getVoiceNote(ctx, id)).toMatchObject({ status: "pending", error: "Transcription failed: model overloaded" })
        // Not due yet: the job asks to run again in a minute.
        expect(await transcribeNext(ctx)).toBe(60_000)
        for (const at of ["2026-12-14T20:01:00Z", "2026-12-14T20:06:00Z", "2026-12-14T20:36:00Z"]) {
            setNow(ctx, at)
            expect(await transcribeNext(ctx)).toBe(0)
        }
        expect(attempts).toBe(4)
        expect(getVoiceNote(ctx, id).status).toBe("failed")
        expect(await transcribeNext(ctx)).toBeNull()

        ctx.ai = { run: async () => whisper("Second try")() } as unknown as Ai
        expect(retryTranscription(ctx, id).status).toBe("pending")
        await transcribeNext(ctx)
        expect(getVoiceNote(ctx, id)).toMatchObject({ status: "done", transcript: "Second try" })
    }))

    it("marks notes failed when Workers AI isn't configured", () => withCtx(async ctx => {
        const { id } = await saveVoiceNote(ctx, WEBM, { contentType: "audio/webm" })
        await transcribeNext(ctx)
        expect(getVoiceNote(ctx, id)).toMatchObject({ status: "failed", error: "Workers AI isn't turned on for Gale." })
    }))

    it("lists newest first, searches transcripts and keeps what later processing adds", () => withCtx(async ctx => {
        const texts = ["Pumpkins need more water", "Idea for the Gale audio feature", "Call mom about the trip"]
        let i = 0
        ctx.ai = { run: async () => whisper(texts[i++]!)() } as unknown as Ai
        for (const [index] of texts.entries()) {
            setNow(ctx, `2026-12-14T2${index}:00:00Z`)
            await saveVoiceNote(ctx, WEBM, { contentType: "audio/webm" })
        }
        await runBackground(ctx)
        await runBackground(ctx)
        await runBackground(ctx)
        const all = listVoiceNotes(ctx)
        expect(all.map(note => note.transcript)).toEqual([...texts].reverse())
        expect(listVoiceNotes(ctx, { before: all[0]!.recorded_at }).map(n => n.transcript)).toEqual(texts.slice(0, 2).reverse())

        const [hit] = searchVoiceNotes(ctx, "audio feat")
        expect(hit).toMatchObject({ id: all[1]!.id })
        expect(hit!.snippet).toContain("[audio]")

        const updated = updateVoiceNote(ctx, all[1]!.id, { title: "Audio notes", summary: "Build it", tags: ["gale", "gale", " ideas "], processed: true })
        expect(updated).toMatchObject({ title: "Audio notes", summary: "Build it", tags: ["gale", "ideas"] })
        expect(updated.processed_at).toBeGreaterThan(0)
        expect(listVoiceNotes(ctx, { unprocessed: true }).map(n => n.id)).not.toContain(updated.id)
        expect(searchVoiceNotes(ctx, "ideas").map(h => h.id)).toEqual([updated.id])

        await deleteVoiceNote(ctx, updated.id)
        expect(await ctx.files!.head(`voice/${updated.id}.webm`)).toBeNull()
        expect(searchVoiceNotes(ctx, "audio")).toEqual([])
    }))

    it("refuses things that aren't audio", () => withCtx(async ctx => {
        await expect(saveVoiceNote(ctx, WEBM, { contentType: "text/html" })).rejects.toThrow("WebM")
        await expect(saveVoiceNote(ctx, new TextEncoder().encode("<script>"), { contentType: "audio/webm" })).rejects.toThrow("isn't audio")
        await expect(saveVoiceNote(ctx, new Uint8Array(), { contentType: "audio/webm" })).rejects.toThrow("empty")
        expect(() => getVoiceNote(ctx, "../x")).toThrow("isn't an audio note id")
    }))
})

describe("POST /api/v1/voice", () => {
    it("answers at once and wakes the background job", () => withCtx(async ctx => {
        const headers = { ...await signIn(ctx), "Content-Type": "audio/webm;codecs=opus" }
        const response = await app.fetch(new Request("http://localhost/api/v1/voice?duration_ms=1500", { method: "POST", headers, body: WEBM }), { ctx })
        expect(response.status).toBe(201)
        const note = await response.json() as { id: string; status: string; duration_ms: number }
        expect(note).toMatchObject({ status: "pending", duration_ms: 1500 })
        expect(wakes(ctx)).toEqual([0])

        const list = await app.fetch(new Request("http://localhost/api/v1/voice", { headers }), { ctx })
        expect((await list.json() as { notes: { id: string }[] }).notes.map(n => n.id)).toEqual([note.id])
        const audio = await app.fetch(new Request(`http://localhost/files/voice/${note.id}.webm`, { headers }), { ctx })
        expect(audio.headers.get("content-type")).toBe("audio/webm")
        expect(new Uint8Array(await audio.arrayBuffer())).toEqual(WEBM)
    }))
})
