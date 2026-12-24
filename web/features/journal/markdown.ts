/**
 * The Markdown Gale's notes use, parsed one line at a time: enough to style a line,
 * and to know which characters are syntax that can be hidden. Notes are always plain text.
 */

export type TaskMark = "_" | "√" | "~" | "X"

/** What a line starts with. `length` counts the characters up to the line's own text. */
export type LinePrefix =
    | { kind: "h1" | "h2" | "h3"; length: number }
    | { kind: "task"; length: number; indent: number; mark: TaskMark; /** Where the mark is in the line. */ at: number }
    | { kind: "bullet" | "quote"; length: number; indent: number }
    | { kind: "number"; length: number; indent: number }

export function linePrefix(line: string): LinePrefix | null {
    const heading = line.match(/^(#{1,6})\s+/)
    if (heading) return { kind: heading[1]!.length === 1 ? "h1" : heading[1]!.length === 2 ? "h2" : "h3", length: heading[0].length }
    const list = line.match(/^(\s*)([_√~X]|[-*]|>|\d[\d.]*\.)\s+/)
    if (!list) return null
    const [{ length }, { length: indent }, marker] = list as unknown as [string, string, string]
    if (/[_√~X]/.test(marker)) return { kind: "task", length, indent, mark: marker as TaskMark, at: indent }
    if (marker === ">") return { kind: "quote", length, indent }
    return { kind: marker === "-" || marker === "*" ? "bullet" : "number", length, indent }
}

/** Tapping a task: done ⇄ to do. Started work (~) becomes done, and a stopped task (X) goes back to to do. */
export const nextMark = (mark: TaskMark): TaskMark => mark === "_" || mark === "~" ? "√" : "_"

/** Styled text at [from, to) in the line; the syntax around [textFrom, textTo) can be hidden. */
export type Inline = {
    kind: "bold" | "italic" | "underline" | "highlight" | "strike" | "code" | "wiki" | "link" | "image" | "url"
    from: number
    to: number
    textFrom: number
    textTo: number
    /** The note name (wiki) or address (link, image, url). */
    target?: string
}

const URL_CHARS = String.raw`[a-z][a-z+.-]*:\/\/[-_!?&:a-zA-Z0-9@%.+~#=/;,()']*[-_&a-zA-Z0-9@%+~#=/]`

/** In order: at the same position the first match wins. Contents can't start or end with a space, so "2 * 3 * 4" is left alone. */
const INLINE: [Inline["kind"], string, string][] = [
    ["code", "`", "(`)([^`]+)(`)"],
    ["image", "!", String.raw`(!\[)([^\]]*)(\]\(([^()\s]+)\))`],
    ["wiki", "[", String.raw`(\[\[)([^\[\]]+)(\]\])`],
    ["link", "[", String.raw`(\[)([^\[\]]+)(\]\(([^()\s]+(?:\([^()\s]*\)[^()\s]*)*)\))`],
    ["bold", "*", String.raw`(\*\*)(?!\s)((?:[^*]|\*(?!\*))+?)(?<!\s)(\*\*)`],
    ["bold", "_", String.raw`(?<![\p{L}\p{N}_])(__)(?!\s)([^_]+)(?<!\s)(__)(?![\p{L}\p{N}_])`],
    ["italic", "*", String.raw`(\*)(?![\s*])([^*]+)(?<!\s)(\*)`],
    // Markdown has no underline of its own; <u> is what other Markdown apps read.
    ["underline", "<", String.raw`(<u>)(?!\s)(.+?)(?<!\s)(<\/u>)`],
    ["highlight", "=", String.raw`(==)(?!\s)([^=]+)(?<!\s)(==)`],
    ["strike", "~", String.raw`(~~)(?!\s)(.+?)(?<!\s)(~~)`],
    ["url", "", `()(${URL_CHARS})()`],
]
const PATTERNS = INLINE.map(([kind, first, source]) => ({ kind, first, pattern: new RegExp(source, "uy") }))

/** Styled ranges in line[from, to), outer before inner. */
export function parseInline(line: string, from = 0, to = line.length): Inline[] {
    const text = line.slice(0, to)
    const result: Inline[] = []
    for (let at = from; at < to;) {
        const found = matchAt(text, at)
        if (!found) { at++; continue }
        result.push(found)
        if (["bold", "italic", "underline", "highlight", "strike", "link"].includes(found.kind)) {
            result.push(...parseInline(line, found.textFrom, found.textTo).filter(inner => found.kind !== "link" || !["link", "wiki", "url"].includes(inner.kind)))
        }
        at = found.to
    }
    return result
}

function matchAt(text: string, at: number): Inline | null {
    for (const { kind, first, pattern } of PATTERNS) {
        if (first ? text[at] !== first : !/[a-z]/.test(text[at]!) || /[a-zA-Z0-9]/.test(text[at - 1] ?? "")) continue
        pattern.lastIndex = at
        const match = pattern.exec(text)
        if (!match) continue
        const textFrom = at + match[1]!.length
        const target = kind === "wiki" || kind === "url" ? match[2]! : match[4]
        return { kind, from: at, to: at + match[0].length, textFrom, textTo: textFrom + match[2]!.length, target }
    }
    return null
}

/** What Enter does in a list: the next line's prefix, "" to end the list (the item is empty), or null for a plain new line. */
export function continueList(line: string, column: number): string | null {
    const prefix = linePrefix(line)
    if (!prefix || !("indent" in prefix) || column < prefix.length) return null
    if (!line.slice(prefix.length).trim()) return ""
    const text = line.slice(0, prefix.length)
    if (prefix.kind === "task") return text.replace(prefix.mark, "_")
    if (prefix.kind === "number") return text.replace(/(\d+)\.(\s+)$/, (_, number, space) => `${Number(number) + 1}.${space}`)
    return text
}
