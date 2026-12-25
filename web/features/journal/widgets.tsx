import { lazy, Suspense } from "react"
import { NOTES_FOLDER } from "../../../shared/links"
import { api } from "../../api/client"
import { onLinkClick } from "../../shell/router"
import type { WidgetDef, WidgetProps } from "../../shell/widget"
import { useNoteLinks, useOpenNote } from "./links"
import { FullNoteMap, NoteMap } from "./NoteMap"
import { noteUrl } from "./paths"

/** Loaded when a note opens, so CodeMirror doesn't slow down the diary. */
const LazyNoteEditor = lazy(() => import("./NoteEditor").then(module => ({ default: module.NoteEditor })))
const NoteEditor = (props: WidgetProps) => <Suspense><LazyNoteEditor {...props} /></Suspense>

/** Notes that link to this one with [[wiki links]]. */
function Backlinks({ notePath }: WidgetProps) {
    const { data } = useNoteLinks("backlinks", notePath!, () => api.notes.backlinks(notePath!))
    return <div className="note-links flex col">
        <label className="center">Linked References</label>
        {data?.notes.length === 0 && <p className="pad grey">No notes link here yet.</p>}
        {data?.notes.map(note => <a key={note.path} className="pad bb" href={noteUrl(note.path)} onClick={onLinkClick}
            title={note.path.replace(/\.md$/, "")}>{note.title}</a>)}
    </div>
}

/** Links in notes/ whose note hasn't been written yet. Clicking one creates it. */
function MissingNotes({ notePath }: WidgetProps) {
    const openNote = useOpenNote()
    const { data } = useNoteLinks("missing", notePath!, () => api.notes.missing(NOTES_FOLDER))
    return <div className="note-links flex col">
        <label className="center">Not Written Yet</label>
        {data?.notes.length === 0 && <p className="pad grey">Every linked note exists.</p>}
        {data?.notes.map(note => <a key={note.path} className="pad bb" href={noteUrl(note.path)} onClick={event => void openNote(event, { ...note, exists: false })}
            title={`Linked from ${note.linked_from.map(path => path.replace(/\.md$/, "")).join(", ")}`}>{note.name}</a>)}
    </div>
}

export const journalWidgets: WidgetDef[] = [
    { id: "journal.editor", title: "Note", sizes: ["main"], component: NoteEditor, className: "note" },
    { id: "journal.backlinks", title: "Linked references", sizes: ["sidebar"], component: Backlinks },
    { id: "journal.missing", title: "Notes not written yet", sizes: ["sidebar"], component: MissingNotes },
    { id: "journal.map", title: "Note map", sizes: ["sidebar"], component: NoteMap },
    { id: "journal.graph", title: "Note graph", sizes: ["main"], component: FullNoteMap },
]
