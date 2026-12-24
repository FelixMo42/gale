import { z } from "zod"

/**
 * A note path is relative, uses "/" folders and ends in ".md",
 * e.g. "diary/2026-12-14.md" or "blog/ideas.md".
 */
export const NotePath = z.string()
    .regex(/^(?!\/)(?!.*\.\.)(?!.*\/\/)[^\\\0]+\.md$/, "Use a relative path ending in .md, like diary/2026-12-14.md.")
    .max(512)

export type Note = {
    path: string
    content: string
    /** ms since epoch; 0 when the note doesn't exist yet (content is the template). */
    updated_at: number
    exists: boolean
}

export type NoteSummary = { path: string; updated_at: number }
/** A note that links to another. `title` is its first heading, or its file name without one. */
export type Backlink = NoteSummary & { title: string }
/** A note that is linked to but not written yet. `path` is where it would be created. */
export type MissingNote = { path: string; name: string; linked_from: string[] }
/** Notes connected to one note through links, in either direction, however many steps away. */
export type NoteGraph = {
    nodes: { path: string; name: string; exists: boolean }[]
    /** Pairs of node paths. Two notes that link to each other have one entry per direction. */
    links: { from: string; to: string }[]
}
export type SearchHit = { path: string; snippet: string }
export type Revision = { id: number; path: string; saved_at: number; source: string; length: number }

export const NoteSource = z.enum(["web", "agent", "import"])
export type NoteSource = z.infer<typeof NoteSource>

export const WriteNote = z.object({
    content: z.string().max(2_000_000),
    source: NoteSource.default("web"),
    /** Optional optimistic check: fail with 409 if the note changed since this time. */
    if_updated_at: z.number().optional(),
    /**
     * The text this edit started from. If the note changed since, the two edits are merged
     * instead of the newer one being overwritten; the response has the merged content.
     */
    base_content: z.string().max(2_000_000).optional(),
})

export const AppendNote = z.object({
    text: z.string().min(1).max(200_000),
    source: NoteSource.default("agent"),
})
