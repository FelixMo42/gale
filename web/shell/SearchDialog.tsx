import { useQuery } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { noteUrl } from "../features/journal/paths"
import { navigate } from "./router"

function fuzzy(query: string, target: string) {
    let qi = 0
    for (let i = 0; i < target.length && qi < query.length; i++) {
        if (target[i]!.toLowerCase() === query[qi]!.toLowerCase()) qi++
    }
    return qi === query.length
}

/** Gale's own pages, listed before notes. Their paths are reserved, so no note can take them. */
const PAGES = [
    { href: "/events", label: "events", snippet: "upcoming events from every feed" },
    { href: "/graph", label: "graph", snippet: "every note and how they link together" },
    { href: "/settings", label: "settings", snippet: "passkeys, agents, phone widgets, images" },
]

/** Cmd+P: jump to a page or a note by name, or find text inside notes. */
export function SearchDialog({ onClose }: { onClose(): void }) {
    const dialog = useRef<HTMLDialogElement>(null)
    const [q, setQ] = useState("")
    const notes = useQuery({ queryKey: ["notes"], queryFn: () => api.notes.list() })
    const fullText = useQuery({ queryKey: ["search", q], queryFn: () => api.notes.search(q), enabled: q.trim().length > 1 })
    useEffect(() => { dialog.current?.showModal() }, [])

    const names = notes.data?.notes.map(note => note.path.replace(/\.md$/, "")) ?? []
    const results = [
        ...PAGES.filter(page => fuzzy(q, page.label)),
        ...names.filter(name => fuzzy(q, name)).map(name => ({ href: `/${name}`, label: name, snippet: "" })),
        ...(fullText.data?.hits ?? []).map(hit => ({ href: noteUrl(hit.path), label: hit.path.replace(/\.md$/, ""), snippet: hit.snippet })),
    ].filter((result, index, all) => all.findIndex(other => other.href === result.href) === index).slice(0, 50)
    const open = (href: string) => { onClose(); navigate(href) }
    const move = (step: number) => {
        const links = [...dialog.current!.querySelectorAll<HTMLAnchorElement>("#results a")]
        const index = links.indexOf(document.activeElement as HTMLAnchorElement)
        links[Math.min(Math.max(index + step, 0), links.length - 1)]?.focus()
    }

    return <dialog ref={dialog} id="search-dialog" onClose={onClose}
        onClick={e => { if (e.target === dialog.current) onClose() }}
        onKeyDown={e => {
            if (e.key === "ArrowDown") { e.preventDefault(); move(1) }
            else if (e.key === "ArrowUp") { e.preventDefault(); move(-1) }
        }}>
        <input autoFocus value={q} placeholder="Go to a page or note, or search inside notes"
            onChange={e => setQ(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter" && results[0]) open(results[0].href) }} />
        <div id="results">
            {results.map(result => <a key={result.href} href={result.href} onClick={e => { e.preventDefault(); open(result.href) }}>
                {result.label}{result.snippet && <small className="grey"> — {result.snippet}</small>}
            </a>)}
            {q && !names.includes(q) && !q.includes(".") && !PAGES.some(page => page.label === q.toLowerCase()) && <a className="create" href={`/${q}`} onClick={e => { e.preventDefault(); open(`/${q}`) }}>
                Create “{q}”
            </a>}
        </div>
    </dialog>
}
