import { z } from "zod"

/**
 * Audio notes: quick spoken thoughts. The recording goes to R2 (never git), a
 * background job transcribes it with Workers AI, and later processing (an agent
 * or a batch job) can add a title, summary and tags and mark it processed.
 */

/** Where recordings live in R2; served to signed-in browsers at /files/voice/<id>.<ext>. */
export const VOICE_PREFIX = "voice/"
/** Whisper on Workers AI takes the whole file at once; 25 MB is about 2 hours of Opus at 24 kbps. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024

export const AUDIO_TYPES = {
    "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/aac": "aac",
    "audio/mpeg": "mp3", "audio/wav": "wav", "audio/x-wav": "wav",
} as const

export const VoiceNoteId = z.string().regex(/^[0-9a-z]{8,40}$/, "That isn't an audio note id.")

export type VoiceStatus = "pending" | "done" | "failed"

export type VoiceNote = {
    id: string
    /** ms since epoch, and the day it falls on in Felix's time zone. */
    recorded_at: number
    day: string
    duration_ms: number
    /** Plays the recording (signed-in browsers only). */
    audio_url: string
    mime_type: string
    size: number
    status: VoiceStatus
    /** Why the last transcription attempt failed. */
    error: string | null
    transcript: string | null
    language: string | null
    title: string | null
    summary: string | null
    tags: string[]
    /** When later processing finished with this note; null = still to process. */
    processed_at: number | null
}

export type VoiceSearchHit = { id: string; recorded_at: number; title: string | null; snippet: string }

export const ListVoiceQuery = z.object({
    limit: z.coerce.number().int().min(1).max(200).optional(),
    /** Only notes recorded before this time (ms), for paging back. */
    before: z.coerce.number().int().optional(),
    status: z.enum(["pending", "done", "failed"]).optional(),
    /** "true": only notes later processing hasn't handled yet. */
    unprocessed: z.enum(["true", "false"]).optional(),
})

export const UploadVoiceQuery = z.object({
    duration_ms: z.coerce.number().int().min(0).max(24 * 60 * 60 * 1000).optional(),
    /** When recording started (ms); defaults to now. Lets a phone upload a note recorded offline. */
    recorded_at: z.coerce.number().int().min(0).optional(),
})

export const UpdateVoiceNote = z.object({
    title: z.string().max(200).nullable().optional(),
    summary: z.string().max(20_000).nullable().optional(),
    tags: z.array(z.string().min(1).max(60)).max(30).optional(),
    /** Fix the transcript by hand. */
    transcript: z.string().max(500_000).optional(),
    /** true marks the note processed now; false puts it back in the queue. */
    processed: z.boolean().optional(),
})
export type UpdateVoiceNote = z.infer<typeof UpdateVoiceNote>
