import type { EditorView } from "@codemirror/view"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { api } from "../../api/client"
import { openLink } from "../../shell/router"
import type { WidgetProps } from "../../shell/widget"
import { createNoteEditor, insertTimestampHeading, showText } from "./editor"
import { NoteSync } from "./sync"

/** How often an open, visible note looks for edits made elsewhere. */
const REFRESH_MS = 20_000
/** Browsers refuse larger requests from a page that is closing. */
const MAX_EXIT_BYTES = 60_000

/** Editable Markdown note. Saves shortly after you stop typing, and when you leave. */
export function NoteEditor({ notePath }: WidgetProps) {
    const path = notePath!
    const client = useQueryClient()
    const note = useQuery({ queryKey: ["note", path], queryFn: () => api.notes.read(path), staleTime: Infinity, refetchOnWindowFocus: false })
    const element = useRef<HTMLDivElement>(null)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        if (!element.current || !note.data) return
        let view: EditorView
        const sync = new NoteSync(note.data.content, {
            read: () => api.notes.read(path),
            write: (content, base) => api.notes.write(path, content, base),
            writeOnExit: (content, base) => {
                const body = JSON.stringify({ content, base_content: base, source: "web" })
                void fetch(`/api/v1/notes/note?path=${encodeURIComponent(path)}`, {
                    method: "PUT", keepalive: new Blob([body]).size < MAX_EXIT_BYTES, headers: { "Content-Type": "application/json" }, body,
                }).catch(() => {})
            },
            getText: () => view.state.doc.toString(),
            setText: text => showText(view, text),
            onSaved: saved => client.setQueryData(["note", path], saved),
            onError: setError,
        })
        view = createNoteEditor({
            parent: element.current,
            text: note.data.content,
            onEdit: () => sync.edited(),
            openLink,
            noteNames: async () => {
                const { notes } = await client.fetchQuery({ queryKey: ["notes"], queryFn: () => api.notes.list(), staleTime: 60_000 })
                return notes.map(other => other.path.replace(/\.md$/, ""))
            },
        })
        // A note opened before is drawn from memory, so check for a newer version.
        void sync.refresh()

        const onVisibility = () => void (document.visibilityState === "hidden" ? sync.save() : sync.refresh())
        const onExit = () => sync.exit()
        const onFocus = () => void sync.refresh()
        const onOnline = () => void sync.save()
        const onTimestamp = () => insertTimestampHeading(view)
        const timer = setInterval(() => { if (document.visibilityState === "visible") void sync.refresh() }, REFRESH_MS)
        document.addEventListener("visibilitychange", onVisibility)
        window.addEventListener("pagehide", onExit)
        window.addEventListener("focus", onFocus)
        window.addEventListener("online", onOnline)
        window.addEventListener("gale:timestamp", onTimestamp)
        return () => {
            clearInterval(timer)
            document.removeEventListener("visibilitychange", onVisibility)
            window.removeEventListener("pagehide", onExit)
            window.removeEventListener("focus", onFocus)
            window.removeEventListener("online", onOnline)
            window.removeEventListener("gale:timestamp", onTimestamp)
            sync.close()
            view.destroy()
        }
        // Only re-attach when the note itself changes, not after our own saves.
    }, [path, note.isSuccess]) // eslint-disable-line react-hooks/exhaustive-deps

    if (note.error && !note.data) return <p className="pad gcal-error">{note.error.message}</p>
    return <>
        {error && <p className="pad gcal-error" role="status">{error}</p>}
        <div ref={element} className="editor" />
    </>
}
