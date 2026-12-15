/**
 * Gale's markdown line editor: a contenteditable div where every line is a
 * <div>, styled by its markdown (headings, tasks, links…) while the text stays
 * plain markdown. Ported from the original editor.js; it handles typing, paste
 * and undo itself so the text and the DOM never disagree.
 */

type Area = [number, number]
type Edit = { area: Area; new: string; old?: string }

export type LineEditorOptions = {
    /** Called with the full text after every edit. */
    onChange(text: string): void
    /** Build the href for a [[wiki link]]. */
    linkHref(name: string): string
}

export class LineEditor {
    private undos: Edit[] = []
    private redos: Edit[] = []
    private readonly onKeyDown = (event: KeyboardEvent) => {
        const edit = this.keyToEdit(formatKey(event), event)
        if (edit) this.register(edit, event)
    }
    private readonly onPaste = (event: ClipboardEvent) => {
        const area = this.getArea()
        if (!area) return
        const edit = this.replace(area, event.clipboardData?.getData("text/plain") ?? "")
        this.register(edit, event)
    }

    constructor(private el: HTMLElement, private options: LineEditorOptions) {
        el.addEventListener("keydown", this.onKeyDown)
        el.addEventListener("paste", this.onPaste)
    }

    destroy() {
        this.el.removeEventListener("keydown", this.onKeyDown)
        this.el.removeEventListener("paste", this.onPaste)
    }

    setText(text: string) {
        this.el.replaceChildren(...text.split("\n").map(line => this.createLine(line)))
        this.undos = []
        this.redos = []
    }

    getText() {
        return [...this.el.childNodes].map(node => {
            if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ""
            const element = node as HTMLElement
            return element.innerText === "\n" ? "" : element.innerText
        }).join("\n")
    }

    /** Appends "## HH:MM" at the end and puts the caret under it. */
    insertTimestampHeading(now = new Date()) {
        const content = this.getText()
        const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
        const text = `${content.length > 0 && !content.endsWith("\n") ? "\n" : ""}\n## ${time}\n\n`
        this.el.focus()
        this.register(this.replace([content.length, content.length], text))
    }

    private register(edit: Edit, event?: Event & { preventDefault(): void }) {
        event?.preventDefault()
        if (!event || formatKey(event as KeyboardEvent) !== "[cmd]z") this.addUndo(edit)
        this.options.onChange(this.getText())
    }

    private addUndo(edit: Edit) {
        const last = this.undos.at(-1)
        if (last && !edit.old && !last.old && edit.area[0] === last.area[0] + last.new.length) {
            last.new += edit.new
        } else if (last && !edit.new && !last.new && edit.area[1] === last.area[0]) {
            last.old = (edit.old ?? "") + (last.old ?? "")
            last.area[0] = edit.area[0]
        } else {
            this.undos.push(edit)
        }
    }

    private keyToEdit(key: string, event: KeyboardEvent): Edit | undefined {
        const area = this.getArea()
        if (!area) return
        if (key === "Backspace") {
            if (area[0] !== area[1]) return this.replace(area, "")
            if (area[0] > 0) return this.replace([area[0] - 1, area[0]], "")
        } else if (key === "Enter") {
            return this.replace(area, "\n")
        } else if (key.length === 1) {
            return this.replace(area, event.key)
        } else if (key === "[cmd]z") {
            const edit = this.undos.pop()
            if (edit) {
                const undone = this.undo(edit)
                this.redos.push(undone)
                return undone
            }
        } else if (key === "[cmd][shift]z") {
            const edit = this.redos.pop()
            if (edit) return this.undo(edit)
        }
    }

    private undo(edit: Edit) {
        return this.replace([edit.area[0], edit.area[0] + edit.new.length], edit.old ?? "")
    }

    private replace(area: Area, text: string): Edit {
        const edit: Edit = { area, new: text }
        if (area[0] !== area[1]) {
            const range = this.areaToRange(area)
            const a = parentLine(range.startContainer)
            const b = parentLine(range.endContainer)
            edit.old = fragmentText(range.extractContents())
            if (a !== b) {
                a.append(...b.childNodes)
                b.remove()
            }
        }
        const range = this.areaToRange([area[0], area[0]])
        if (text) range.insertNode(document.createTextNode(text))
        const line = parentLine(range.startContainer)
        for (const part of (line.textContent ?? "").split("\n")) line.parentNode!.insertBefore(this.createLine(part), line)
        line.remove()

        const caret = area[0] + text.length
        const selection = window.getSelection()!
        selection.removeAllRanges()
        selection.addRange(this.areaToRange([caret, caret]))
        return edit
    }

    private areaToRange(area: Area) {
        const range = document.createRange()
        let start = true
        this.walk((node, index) => {
            const length = node.textContent?.length ?? 0
            if (start && area[0] <= index + length) {
                start = false
                range.setStart(node, area[0] - index)
            }
            if (!start && area[1] <= index + length) {
                range.setEnd(node, area[1] - index)
                return true
            }
        })
        return range
    }

    private getArea(): Area | undefined {
        const selection = window.getSelection()
        if (!selection?.rangeCount) return
        const range = selection.getRangeAt(0)
        const area: Area = [0, 0]
        let start = true
        this.walk((node, index) => {
            if (start && node === range.startContainer) {
                area[0] = index + range.startOffset
                start = false
            }
            if (!start && node === range.endContainer) {
                area[1] = index + range.endOffset
                return true
            }
        })
        return area
    }

    private walk(fn: (node: Node, index: number) => boolean | void, index = -1) {
        const walker = document.createTreeWalker(this.el)
        while (walker.nextNode()) {
            const node = walker.currentNode
            if (node.nodeName === "#text") {
                if (fn(node, index)) return
                index += node.textContent?.length ?? 0
            } else if ((node as HTMLElement).tagName === "DIV") {
                index += 1
                if ((node as HTMLElement).innerHTML === "<br>" && fn(node, index)) return
            }
        }
    }

    private createLine(text: string) {
        const el = document.createElement("div")
        el.className = text.startsWith("# ") ? "h1 line" : text.startsWith("## ") ? "h2 line" : "line"
        el.innerHTML = lineToHtml(text, this.options.linkHref)
        requestAnimationFrame(() => {
            const first = el.firstElementChild as HTMLElement | null
            if (first?.classList.contains("indent")) {
                el.style.paddingLeft = `${first.scrollWidth}px`
                el.style.textIndent = `-${first.scrollWidth}px`
            }
        })
        return el
    }
}

function formatKey(event: KeyboardEvent) {
    return `${event.metaKey ? "[cmd]" : ""}${event.metaKey && event.shiftKey ? "[shift]" : ""}${event.key}`
}

function parentLine(node: Node): HTMLElement {
    let current: Node | null = node
    while (current && (current as HTMLElement).tagName !== "DIV") current = current.parentNode
    return current as HTMLElement
}

function fragmentText(fragment: DocumentFragment) {
    if ((fragment.childNodes[0] as HTMLElement | undefined)?.tagName === "DIV") {
        return [...fragment.childNodes].map(child => child.textContent).join("\n")
    }
    return fragment.textContent ?? ""
}

const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")

/** Wraps markdown syntax in spans for styling; the text itself is unchanged. */
export function lineToHtml(line: string, linkHref: (name: string) => string) {
    if (line.length === 0) return "<br>"
    const patterns: [RegExp, (match: string) => string][] = [
        [/\*[^*]*\*/g, g => `<i>${g}</i>`],
        [/\*\*[^*]*\*\*/g, g => `<b>${g}</b>`],
        [/__[^_]*__/g, g => `<b>${g}</b>`],
        [/==[^=]*==/g, g => `<span class="highlight">${g}</span>`],
        [/~~.*~~/g, g => `<span class="strike">${g}</span>`],
        [/^\s*√\s+/g, g => `<span class="indent task done">${g}</span>`],
        [/^\s*_\s+/g, g => `<span class="indent task todo">${g}</span>`],
        [/^\s*~\s+/g, g => `<span class="indent task work">${g}</span>`],
        [/^\s*X\s+/g, g => `<span class="indent task stop">${g}</span>`],
        [/^\s*-\s+/g, g => `<span class="indent">${g}</span>`],
        [/^\s*\*\s+/g, g => `<span class="indent">${g}</span>`],
        [/^\s*&gt;\s+/g, g => `<span class="indent">${g}</span>`],
        [/^\s*\d[\d.]*\.\s+/g, g => `<span class="indent">${g}</span>`],
        [/\[\[[^\]]+\]\]/g, g => `<a href="${linkHref(g.slice(2, -2))}">${g}</a>`],
        [/[a-z]+:\/\/[-_!?&:a-zA-Z0-9@%.+~#=/;]{2,256}/g, g => `<a href="${g}">${g}</a>`],
    ]
    let html = escapeHtml(line)
    for (const [pattern, wrap] of patterns) {
        for (const match of new Set(html.match(pattern) ?? [])) html = html.replaceAll(match, wrap(match))
    }
    return html
}
