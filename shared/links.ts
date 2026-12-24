/**
 * [[Wiki links]] between notes: how they are found in Markdown and which note
 * each one means. Used by the Worker (backlinks, note map) and the web app.
 */

/** Notes in this folder get the note map and link lists beside them. */
export const NOTES_FOLDER = "notes/"

const LINK = /\[\[([^\]\n]+)\]\]/g

/** The names inside every [[wiki link]] in a note, as written. */
export const linkNames = (content: string) => [...content.matchAll(LINK)].map(match => match[1]!)

/** Rewrites the name inside every [[wiki link]] in a note. */
export const replaceLinkNames = (content: string, replace: (name: string) => string) =>
    content.replace(LINK, (_, name: string) => `[[${replace(name)}]]`)

const normalize = (name: string) => name.trim().replaceAll(" ", "_").toLowerCase()
const lastPart = (name: string) => name.slice(name.lastIndexOf("/") + 1)

export type LinkTarget = { path: string; exists: boolean }

/**
 * Returns a function that says which note a [[name]] written in the note `from` means:
 * the one in the same folder, else the one at that full path, else one with that name in
 * any folder (shortest path first). If there is none, the new note goes in the same folder,
 * unless the name has a folder of its own, like [[blog/ideas]].
 */
export function linkResolver(paths: string[]): (name: string, from: string) => LinkTarget {
    const byName = new Map<string, string>()
    const byLastPart = new Map<string, string>()
    for (const path of [...paths].sort((a, b) => a.length - b.length || (a < b ? -1 : 1))) {
        const name = normalize(path.replace(/\.md$/, ""))
        if (!byName.has(name)) byName.set(name, path)
        if (!byLastPart.has(lastPart(name))) byLastPart.set(lastPart(name), path)
    }
    return (name, from) => {
        const target = normalize(name)
        const folder = from.slice(0, from.lastIndexOf("/") + 1)
        const existing = byName.get(normalize(folder) + target) ?? byName.get(target) ?? byLastPart.get(target)
        if (existing) return { path: existing, exists: true }
        const parent = target.includes("/") ? "" : folder
        return { path: `${parent}${target}.md`, exists: false }
    }
}
