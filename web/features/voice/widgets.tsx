import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import type { VoiceNote } from "../../../worker/features/voice/schema"
import { api } from "../../api/client"
import { navigate, onLinkClick, useLocation } from "../../shell/router"
import type { WidgetDef, WidgetProps } from "../../shell/widget"
import { enqueue, onUploaded, useOutbox } from "./outbox"
import { formatDuration, useRecorder } from "./recorder"

/**
 * Quick capture: tap, talk, tap. The recording is kept on the phone until Gale
 * has it, and Gale transcribes it in the background, so there's nothing to wait for.
 * /voice?record=1 (the app icon's "Record" shortcut) starts recording right away.
 */
function Record({ size }: WidgetProps) {
    const url = useLocation()
    const outbox = useOutbox()
    const [saved, setSaved] = useState(false)
    const recorder = useRecorder(recording => {
        setSaved(true)
        return enqueue({ id: crypto.randomUUID(), ...recording })
    })
    const recording = recorder.phase.kind === "recording"

    useEffect(() => {
        if (url.pathname !== "/voice" || url.searchParams.get("record") !== "1") return
        navigate("/voice", { replace: true })
        void recorder.start()
    }, [url])

    useEffect(() => {
        if (!saved) return
        const timer = setTimeout(() => setSaved(false), 4000)
        return () => clearTimeout(timer)
    }, [saved])

    let status: React.ReactNode = size === "sidebar"
        ? <a href="/voice" onClick={onLinkClick}>Audio notes</a>
        : "Tap to record a thought. It’s transcribed in the background."
    if (recorder.phase.kind === "error") status = <span className="error">{recorder.phase.message}</span>
    else if (recorder.phase.kind === "starting") status = "Starting the microphone…"
    else if (recording) status = <>Recording <b>{formatDuration(recorder.elapsed)}</b></>
    else if (outbox.error) status = <span className="error">{outbox.error}</span>
    else if (outbox.uploading) status = `Uploading${outbox.waiting > 1 ? ` ${outbox.waiting} recordings` : ""}…`
    else if (saved) status = "Saved. Transcribing in the background."

    return <div className={`voice-record voice-record-${size}`}>
        <button type="button" className={`voice-button${recording ? " recording" : ""}`}
            aria-label={recording ? "Stop and save" : "Record an audio note"}
            disabled={recorder.phase.kind === "starting"}
            onClick={() => recording ? recorder.stop() : void recorder.start()}>
            <span className="voice-icon" />
        </button>
        <div className="voice-status" role="status">{status}</div>
        {recording && <button type="button" className="voice-cancel" onClick={recorder.cancel}>Discard</button>}
    </div>
}

const when = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })

function VoiceItem({ note, refresh }: { note: VoiceNote; refresh(): void }) {
    const [open, setOpen] = useState(false)
    const retry = useMutation({ mutationFn: () => api.voice.retry(note.id), onSuccess: refresh })
    const remove = useMutation({ mutationFn: () => api.voice.remove(note.id), onSuccess: refresh })
    const text = note.transcript ?? ""
    return <li className="voice-note">
        <div className="voice-note-head">
            <b>{note.title || when(note.recorded_at)}</b>
            <small className="grey">{note.title && `${when(note.recorded_at)} · `}{formatDuration(note.duration_ms)}</small>
            {note.tags.map(tag => <span key={tag} className="voice-tag">{tag}</span>)}
        </div>
        {note.summary && <p className="voice-summary">{note.summary}</p>}
        {note.status === "pending" && <p className="grey"><i>Transcribing…</i></p>}
        {note.status === "failed" && <p className="error">
            Couldn’t transcribe this{note.error ? ` (${note.error})` : ""}. <button type="button" onClick={() => retry.mutate()} disabled={retry.isPending}>Try again</button>
        </p>}
        {note.status === "done" && (text
            ? <p className={`voice-transcript${open ? " open" : ""}`} onClick={() => setOpen(!open)}>{text}</p>
            : <p className="grey"><i>No speech found.</i></p>)}
        <div className="voice-note-actions">
            <audio controls preload="none" src={note.audio_url} />
            <button type="button" onClick={() => { if (confirm("Delete this audio note and its recording?")) remove.mutate() }}>Delete</button>
        </div>
    </li>
}

/** Every audio note, newest first, with search over transcripts, summaries and tags. */
function Notes() {
    const client = useQueryClient()
    const [q, setQ] = useState("")
    const searching = q.trim().length > 1
    const refresh = () => void client.invalidateQueries({ queryKey: ["voice"] })
    useEffect(() => onUploaded(refresh), [])

    const list = useQuery({
        queryKey: ["voice", "list"],
        queryFn: () => api.voice.list({ limit: 200 }),
        // Check back while something is still being transcribed.
        refetchInterval: query => query.state.data?.notes.some(note => note.status === "pending") ? 5000 : false,
    })
    const search = useQuery({
        queryKey: ["voice", "search", q],
        queryFn: () => api.voice.search(q),
        enabled: searching,
        placeholderData: keepPreviousData,
    })
    const notes = list.data?.notes ?? []
    const shown = searching
        ? (search.data?.hits ?? []).map(hit => notes.find(note => note.id === hit.id)).filter(note => !!note)
        : notes

    return <div className="voice-notes">
        <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Search audio notes" />
        {list.error && <p className="error" role="alert">{list.error.message}</p>}
        <ul>{shown.map(note => <VoiceItem key={note.id} note={note} refresh={refresh} />)}</ul>
        {list.data && !shown.length && <p className="grey"><small>{searching ? "No audio notes match." : "No audio notes yet."}</small></p>}
    </div>
}

export const voiceWidgets: WidgetDef[] = [
    { id: "voice.record", title: "Record an audio note", sizes: ["sidebar", "main"], component: Record },
    { id: "voice.notes", title: "Audio notes", sizes: ["main"], component: Notes },
]
