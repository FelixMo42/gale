import { useQuery } from "@tanstack/react-query"
import { api } from "../../api/client"
import { onLinkClick } from "../../shell/router"
import type { WidgetDef, WidgetProps } from "../../shell/widget"
import { NoteEditor } from "./NoteEditor"
import { noteUrl } from "./paths"

/** Notes that link to this one with [[wiki links]]. */
function Backlinks({ notePath }: WidgetProps) {
    const { data } = useQuery({ queryKey: ["backlinks", notePath], queryFn: () => api.notes.backlinks(notePath!), enabled: Boolean(notePath) })
    return <div className="flex col">
        <label className="center">Linked References</label>
        {data?.notes.map(note => <a key={note.path} className="pad bb" href={noteUrl(note.path)} onClick={onLinkClick}>{note.path.replace(/\.md$/, "")}</a>)}
    </div>
}

export const journalWidgets: WidgetDef[] = [
    { id: "journal.editor", title: "Note", sizes: ["main"], component: NoteEditor, className: "note" },
    { id: "journal.backlinks", title: "Linked references", sizes: ["sidebar"], component: Backlinks },
]
