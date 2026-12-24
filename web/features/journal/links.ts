import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import type { MouseEvent } from "react"
import { api } from "../../api/client"
import { navigate } from "../../shell/router"
import { createNote } from "./create"
import { noteUrl } from "./paths"

/**
 * Loads something derived from the links between notes, and loads it again each
 * time the open note is saved, so the sidebars follow what you type.
 */
export function useNoteLinks<T>(kind: "backlinks" | "missing" | "graph", path: string, load: () => Promise<T>) {
    // The same query as the editor's: this only watches when the note was last saved.
    const saved = useQuery({
        queryKey: ["note", path], queryFn: () => api.notes.read(path), staleTime: Infinity, refetchOnWindowFocus: false,
        select: note => note.updated_at,
    }).data
    return useQuery({
        queryKey: ["links", kind, path, saved], queryFn: load, enabled: saved !== undefined,
        placeholderData: keepPreviousData, gcTime: 60_000,
    })
}

/** Click handler for a link to a note, which is created first if it's missing. */
export function useOpenNote() {
    const client = useQueryClient()
    return async (event: MouseEvent, note: { path: string; name: string; exists: boolean }) => {
        // Cmd-click and friends open a tab as usual.
        if (event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        // If it can't be created now, its empty page still opens and creates it on the first edit.
        if (!note.exists) await createNote(client, note.path, note.name).catch(() => {})
        navigate(noteUrl(note.path))
    }
}
