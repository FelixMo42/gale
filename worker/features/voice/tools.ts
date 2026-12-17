import { z } from "zod"
import { run, type RegisterTools } from "../../lib/mcp"
import { UpdateVoiceNote, VoiceNoteId, type VoiceNote } from "./schema"
import { getVoiceNote, listVoiceNotes, searchVoiceNotes, updateVoiceNote } from "./service"

/** Lists send a preview of each transcript; read_voice_note has the whole text. */
const PREVIEW_CHARS = 400
const preview = ({ transcript, audio_url: _audio, mime_type: _mime, size: _size, ...note }: VoiceNote) => ({
    ...note,
    transcript: transcript && transcript.length > PREVIEW_CHARS ? `${transcript.slice(0, PREVIEW_CHARS)}…` : transcript,
    transcript_truncated: !!transcript && transcript.length > PREVIEW_CHARS,
})

export const voiceTools: RegisterTools = (server, ctx) => {
    server.registerTool("list_voice_notes", {
        description: "Felix's audio notes (spoken thoughts recorded on his phone), newest first, with a preview of each transcript. " +
            "Transcription runs in the background: status is pending until it's done (or failed). " +
            "Use unprocessed: true to find notes no agent has summarized or tagged yet, then update_voice_note with processed: true.",
        inputSchema: z.object({
            limit: z.number().int().min(1).max(200).optional().describe("Default 50"),
            before: z.number().int().optional().describe("Only notes recorded before this time (ms since epoch), to page back"),
            status: z.enum(["pending", "done", "failed"]).optional(),
            unprocessed: z.boolean().optional().describe("Only notes not yet marked processed"),
        }),
        annotations: { readOnlyHint: true },
    }, args => run(() => listVoiceNotes(ctx, args).map(preview)))

    server.registerTool("read_voice_note", {
        description: "One audio note with its full transcript, title, summary and tags.",
        inputSchema: z.object({ id: VoiceNoteId }),
        annotations: { readOnlyHint: true },
    }, ({ id }) => run(() => getVoiceNote(ctx, id)))

    server.registerTool("search_voice_notes", {
        description: "Full-text search over audio note transcripts, titles, summaries and tags. Returns ids and matching snippets, best first.",
        inputSchema: z.object({ query: z.string().min(1).describe("Words to search for"), limit: z.number().int().min(1).max(50).optional() }),
        annotations: { readOnlyHint: true },
    }, ({ query, limit }) => run(() => searchVoiceNotes(ctx, query, limit)))

    server.registerTool("update_voice_note", {
        description: "Add what you worked out about an audio note: a short title, a summary, tags (e.g. project names), " +
            "or a corrected transcript. Set processed: true when you're done with it so batch runs skip it next time. " +
            "Only the fields you pass change.",
        inputSchema: UpdateVoiceNote.extend({ id: VoiceNoteId }),
        annotations: { idempotentHint: true },
    }, ({ id, ...update }) => run(() => updateVoiceNote(ctx, id, update)))
}
