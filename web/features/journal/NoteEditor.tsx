import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { api } from "../../api/client"
import type { WidgetProps } from "../../shell/widget"
import { LineEditor } from "./lineEditor"
import { wikiLinkHref } from "./paths"

const SAVE_DELAY_MS = 600

/** Editable markdown note. Saves shortly after you stop typing, and when you leave. */
export function NoteEditor({ notePath }: WidgetProps) {
    const path = notePath!
    const client = useQueryClient()
    const note = useQuery({ queryKey: ["note", path], queryFn: () => api.notes.read(path), staleTime: Infinity, refetchOnWindowFocus: false })
    const element = useRef<HTMLDivElement>(null)
    const editor = useRef<LineEditor | null>(null)
    const [status, setStatus] = useState("")

    useEffect(() => {
        if (!element.current || !note.data) return
        let timer: ReturnType<typeof setTimeout> | undefined
        let unsaved: string | undefined
        const flush = (keepalive = false) => {
            clearTimeout(timer)
            if (unsaved === undefined) return
            const content = unsaved
            unsaved = undefined
            if (keepalive) {
                // The page is going away: send it without waiting.
                fetch(`/api/v1/notes/note?path=${encodeURIComponent(path)}`, {
                    method: "PUT", keepalive: true, headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ content, source: "web" }),
                })
                return
            }
            api.notes.write(path, content)
                .then(saved => { client.setQueryData(["note", path], saved); setStatus("") })
                .catch(error => { unsaved ??= content; setStatus(error instanceof Error ? error.message : "Couldn’t save.") })
        }
        const instance = new LineEditor(element.current, {
            linkHref: wikiLinkHref,
            onChange: text => {
                unsaved = text
                clearTimeout(timer)
                timer = setTimeout(flush, SAVE_DELAY_MS)
            },
        })
        instance.setText(note.data.content)
        editor.current = instance
        const onHide = () => flush(true)
        const onTimestamp = () => instance.insertTimestampHeading()
        window.addEventListener("pagehide", onHide)
        window.addEventListener("gale:timestamp", onTimestamp)
        return () => {
            flush()
            instance.destroy()
            editor.current = null
            window.removeEventListener("pagehide", onHide)
            window.removeEventListener("gale:timestamp", onTimestamp)
        }
        // Only re-attach when the note itself changes, not after our own saves.
    }, [path, note.isSuccess]) // eslint-disable-line react-hooks/exhaustive-deps

    if (note.error) return <p className="pad gcal-error">{note.error.message}</p>
    return <>
        {status && <p className="pad gcal-error" role="status">{status}</p>}
        <div ref={element} className="editor" contentEditable suppressContentEditableWarning spellCheck />
    </>
}
