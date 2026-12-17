import { and, asc, desc, eq, isNull, lt, type SQL } from "drizzle-orm"
import { dayInZone } from "../../../shared/time"
import { voiceNotes } from "../../db/schema"
import { AppError, type Ctx } from "../../lib/context"
import { AUDIO_TYPES, MAX_AUDIO_BYTES, VOICE_PREFIX, VoiceNoteId, type UpdateVoiceNote, type VoiceNote, type VoiceSearchHit, type VoiceStatus } from "./schema"

/**
 * Audio notes. Saving one only stores it (R2 + a row) and wakes the background
 * job, so recording feels instant; `transcribeNext` (run by the Durable Object's
 * alarm, see worker/lib/background.ts) turns each into text with Whisper.
 */

export const WHISPER_MODEL = "@cf/openai/whisper-large-v3-turbo"
/** Waits between transcription attempts; after the last one the note is marked failed. */
const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000]

type Row = typeof voiceNotes.$inferSelect

function toNote(ctx: Ctx, row: Row): VoiceNote {
    return {
        id: row.id,
        recorded_at: row.recordedAt,
        day: dayInZone(new Date(row.recordedAt), ctx.timeZone),
        duration_ms: row.durationMs,
        audio_url: `/files/${row.audioKey}`,
        mime_type: row.mimeType,
        size: row.size,
        status: row.status as VoiceStatus,
        error: row.error,
        transcript: row.transcript,
        language: row.language,
        title: row.title,
        summary: row.summary,
        tags: JSON.parse(row.tags) as string[],
        processed_at: row.processedAt,
    }
}

function bucket(ctx: Ctx) {
    if (!ctx.files) throw new AppError("File storage (R2) isn't turned on for Gale yet.", 503)
    return ctx.files
}

function checkId(id: string) {
    const parsed = VoiceNoteId.safeParse(id)
    if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message, 400)
    return parsed.data
}

function row(ctx: Ctx, id: string): Row {
    const found = ctx.db.select().from(voiceNotes).where(eq(voiceNotes.id, checkId(id))).get()
    if (!found) throw new AppError("No audio note with that id.", 404)
    return found
}

/** Ids sort by recording time: base36 milliseconds, then random characters. */
function newId(recordedAt: number) {
    const random = [...crypto.getRandomValues(new Uint8Array(6))].map(b => (b % 36).toString(36)).join("")
    return recordedAt.toString(36).padStart(9, "0") + random
}

/** "audio/webm;codecs=opus" → "audio/webm" (if it's a type Gale stores). */
export function audioType(contentType: string | undefined): keyof typeof AUDIO_TYPES {
    const type = (contentType ?? "").split(";")[0]!.trim().toLowerCase()
    if (!(type in AUDIO_TYPES)) throw new AppError("Send the recording as WebM, Ogg, MP4/M4A, AAC, MP3 or WAV audio.", 400)
    return type as keyof typeof AUDIO_TYPES
}

/** Checks magic bytes so only real audio is stored (and served with an audio type). */
function looksLikeAudio(b: Uint8Array) {
    const starts = (...bytes: number[]) => bytes.every((byte, i) => b[i] === byte)
    const ascii = (offset: number, text: string) => [...text].every((c, i) => b[offset + i] === c.charCodeAt(0))
    return starts(0x1a, 0x45, 0xdf, 0xa3) // WebM / Matroska
        || ascii(0, "OggS")
        || ascii(4, "ftyp") // MP4 / M4A
        || ascii(0, "ID3") || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0) // MP3, AAC (ADTS)
        || (ascii(0, "RIFF") && ascii(8, "WAVE"))
}

/** Stores a recording and queues it for transcription. Call `ctx.wake()` afterwards. */
export async function saveVoiceNote(ctx: Ctx, bytes: Uint8Array, options: { contentType?: string; durationMs?: number; recordedAt?: number }): Promise<VoiceNote> {
    const mimeType = audioType(options.contentType)
    if (bytes.byteLength === 0) throw new AppError("The recording is empty.", 400)
    if (bytes.byteLength > MAX_AUDIO_BYTES) throw new AppError("Recordings can be at most 25 MB.", 400)
    if (!looksLikeAudio(bytes)) throw new AppError("That file isn't audio Gale can store.", 400)
    const now = ctx.now().getTime()
    const recordedAt = Math.min(options.recordedAt ?? now, now)
    const id = newId(recordedAt)
    const audioKey = `${VOICE_PREFIX}${id}.${AUDIO_TYPES[mimeType]}`
    await bucket(ctx).put(audioKey, bytes, { httpMetadata: { contentType: mimeType } })
    const inserted = ctx.db.insert(voiceNotes).values({
        id, recordedAt, durationMs: options.durationMs ?? 0, audioKey, mimeType, size: bytes.byteLength,
        status: "pending", nextAttemptAt: now, createdAt: now, updatedAt: now,
    }).returning().get()
    return toNote(ctx, inserted)
}

export function getVoiceNote(ctx: Ctx, id: string): VoiceNote {
    return toNote(ctx, row(ctx, id))
}

/** Newest first. */
export function listVoiceNotes(ctx: Ctx, options: { limit?: number; before?: number; status?: VoiceStatus; unprocessed?: boolean } = {}): VoiceNote[] {
    const where: SQL[] = []
    if (options.before !== undefined) where.push(lt(voiceNotes.recordedAt, options.before))
    if (options.status) where.push(eq(voiceNotes.status, options.status))
    if (options.unprocessed) where.push(isNull(voiceNotes.processedAt))
    return ctx.db.select().from(voiceNotes).where(and(...where))
        .orderBy(desc(voiceNotes.recordedAt)).limit(options.limit ?? 50).all()
        .map(found => toNote(ctx, found))
}

/** Full-text search over transcripts, titles, summaries and tags; best match first. */
export function searchVoiceNotes(ctx: Ctx, query: string, limit = 20): VoiceSearchHit[] {
    const words = query.match(/[\p{L}\p{N}_]+/gu) ?? []
    if (!words.length) return []
    const match = words.map((word, index) => `"${word}"${index === words.length - 1 ? "*" : ""}`).join(" ")
    return ctx.sql.exec<VoiceSearchHit>(
        `SELECT v.id AS id, v.recorded_at AS recorded_at, v.title AS title,
                snippet(voice_notes_fts, -1, '[', ']', '…', 16) AS snippet
         FROM voice_notes_fts JOIN voice_notes v ON v.rowid = voice_notes_fts.rowid
         WHERE voice_notes_fts MATCH ? ORDER BY rank LIMIT ?`, match, limit,
    ).toArray()
}

/** Edits what later processing adds (title, summary, tags), fixes a transcript, or marks a note processed. */
export function updateVoiceNote(ctx: Ctx, id: string, update: UpdateVoiceNote): VoiceNote {
    const current = row(ctx, id)
    const now = ctx.now().getTime()
    const set: Partial<Row> = { updatedAt: now }
    if (update.title !== undefined) set.title = update.title?.trim() || null
    if (update.summary !== undefined) set.summary = update.summary?.trim() || null
    if (update.tags !== undefined) set.tags = JSON.stringify([...new Set(update.tags.map(tag => tag.trim()).filter(Boolean))])
    if (update.transcript !== undefined) Object.assign(set, { transcript: update.transcript, status: "done", error: null })
    if (update.processed !== undefined) set.processedAt = update.processed ? now : null
    return toNote(ctx, ctx.db.update(voiceNotes).set(set).where(eq(voiceNotes.id, current.id)).returning().get())
}

/** Queues a note for transcription again (after it failed, or to redo it). Call `ctx.wake()` afterwards. */
export function retryTranscription(ctx: Ctx, id: string): VoiceNote {
    const current = row(ctx, id)
    const now = ctx.now().getTime()
    return toNote(ctx, ctx.db.update(voiceNotes)
        .set({ status: "pending", attempts: 0, nextAttemptAt: now, error: null, updatedAt: now })
        .where(eq(voiceNotes.id, current.id)).returning().get())
}

export async function deleteVoiceNote(ctx: Ctx, id: string) {
    const current = row(ctx, id)
    await ctx.files?.delete(current.audioKey)
    ctx.db.delete(voiceNotes).where(eq(voiceNotes.id, current.id)).run()
}

/**
 * Background job: transcribes the next due note. Returns 0 to be run again at
 * once, the wait until the next retry, or null when nothing is waiting.
 */
export async function transcribeNext(ctx: Ctx): Promise<number | null> {
    const now = ctx.now().getTime()
    const due = ctx.db.select().from(voiceNotes).where(eq(voiceNotes.status, "pending"))
        .orderBy(asc(voiceNotes.nextAttemptAt)).limit(1).get()
    if (!due) return null
    if (due.nextAttemptAt > now) return due.nextAttemptAt - now

    const fail = (error: string, retry: boolean) => {
        const attempts = due.attempts + 1
        const delay = retry ? RETRY_DELAYS_MS[attempts - 1] : undefined
        ctx.db.update(voiceNotes).set({
            attempts, error, updatedAt: now,
            status: delay === undefined ? "failed" : "pending",
            nextAttemptAt: delay === undefined ? due.nextAttemptAt : now + delay,
        }).where(eq(voiceNotes.id, due.id)).run()
        return 0
    }

    if (!ctx.ai) return fail("Workers AI isn't turned on for Gale.", false)
    const object = await ctx.files?.get(due.audioKey)
    if (!object) return fail("The recording is missing from storage.", false)
    const audio = toBase64(new Uint8Array(await object.arrayBuffer()))
    let result: { text?: string; transcription_info?: { language?: string } }
    try {
        result = await ctx.ai.run(WHISPER_MODEL, { audio, vad_filter: true })
    } catch (error) {
        console.error("Transcription failed", due.id, error)
        return fail(`Transcription failed: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500), true)
    }
    ctx.db.update(voiceNotes).set({
        status: "done", transcript: (result.text ?? "").trim(), language: result.transcription_info?.language ?? null,
        error: null, attempts: due.attempts + 1, updatedAt: ctx.now().getTime(),
    }).where(eq(voiceNotes.id, due.id)).run()
    return 0
}

function toBase64(bytes: Uint8Array) {
    let binary = ""
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(binary)
}
