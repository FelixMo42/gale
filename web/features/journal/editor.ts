import { acceptCompletion, autocompletion, completionKeymap, pickedCompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyField, historyKeymap, isolateHistory, redo, undo } from "@codemirror/commands"
import { Annotation, EditorSelection, EditorState, Prec, Transaction, type Range, type Text } from "@codemirror/state"
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type Command, type DecorationSet, type ViewUpdate } from "@codemirror/view"
import type { LinkTarget } from "../../../shared/links"
import { normalizeNewlines, textChanges } from "../../../shared/merge"
import { continueList, linePrefix, nextMark, parseInline, type Inline, type LinePrefix, type TaskMark } from "./markdown"
import { noteUrl } from "./paths"

export type NoteEditorOptions = {
    parent: HTMLElement
    text: string
    /** What editorMemory() returned when this note was last open, to keep its undo history and caret. */
    memory?: unknown
    /** Called after every edit made here (not after showText). */
    onEdit(): void
    /** Follows a link. */
    openLink(href: string, newTab: boolean): void
    /** The note a [[name]] means. Dispatch an empty transaction when the answers change, to redraw the links. */
    resolveNote(name: string): LinkTarget
    /** Follows a [[name]] link, to a note that may not exist yet. */
    openNote(name: string, newTab: boolean): void
    /** Note names to suggest after "[[", without ".md". */
    noteNames(): Promise<string[]>
}

/** Marks a change that came from the Worker rather than from typing. */
const fromElsewhere = Annotation.define<boolean>()

/**
 * Gale's note editor: CodeMirror over plain Markdown text. Markdown syntax is hidden except on the
 * lines being edited, so a note reads like a page and still saves exactly what was typed.
 */
export function createNoteEditor(options: NoteEditorOptions) {
    const { parent, memory, onEdit, noteNames } = options
    const text = normalizeNewlines(options.text)
    const config = {
        extensions: [
            history({ minDepth: 500, joinToEvent: (tr, isAdjacent) => isAdjacent && !startsWord(tr) }),
            Prec.high(keymap.of([
                { key: "Enter", run: enter },
                { key: "ArrowLeft", run: leaveQuote },
                { key: "Alt-ArrowLeft", run: leaveQuote },
                { key: "Tab", run: view => acceptCompletion(view) || indentList(view, 1), shift: view => indentList(view, -1) },
                { key: "Mod-b", run: toggleWrap("**") },
                { key: "Mod-i", run: toggleWrap("*") },
                { key: "Mod-u", run: toggleWrap("<u>", "</u>") },
                // CodeMirror only has this one on Windows and Linux.
                { key: "Mod-y", run: redo, preventDefault: true },
            ])),
            autocompletion({ override: [context => completeNoteName(context, noteNames)], icons: false }),
            keymap.of([...completionKeymap, ...historyKeymap, ...defaultKeymap]),
            EditorView.lineWrapping,
            EditorView.contentAttributes.of({ "aria-label": "Note", spellcheck: "true", autocorrect: "on", autocapitalize: "sentences" }),
            EditorView.updateListener.of(update => {
                if (update.transactions.some(tr => tr.docChanged && !tr.annotation(fromElsewhere))) onEdit()
            }),
            livePreview(options),
            caretOutsideQuoteMarker,
        ],
    }
    const state = memory ? EditorState.fromJSON(memory, config, { history: historyField }) : EditorState.create({ ...config, doc: text })
    const view = new EditorView({ parent, state })
    // The note may have changed since it was last open.
    if (memory && state.doc.toString() !== text) showText(view, text)
    return view
}

/** The text, caret and undo history, to open the note with again. */
export const editorMemory = (view: EditorView): unknown => view.state.toJSON({ history: historyField })

/** Whether typing starts a word (with the space before it) or a line. Each undo takes back one, not everything typed without a pause. */
function startsWord(tr: Transaction) {
    let starts = false
    tr.changes.iterChanges((from, _to, _fromB, _toB, inserted) => {
        const before = tr.startState.sliceDoc(Math.max(from - 1, 0), from)
        if (before === "\n" || (/^\s/.test(inserted.sliceString(0, 1)) && /\S/.test(before))) starts = true
    })
    return starts
}

/**
 * Undo and redo while nothing has the focus, such as after tapping a checkbox. The editor handles
 * the keys itself while it has the focus, and other text fields keep their own undo.
 */
export function undoWithoutFocus(view: EditorView, event: KeyboardEvent) {
    const target = event.target as HTMLElement
    if (event.defaultPrevented || event.altKey || !(event.metaKey || event.ctrlKey)) return
    if (target.isContentEditable || target.closest?.("input, textarea, select, dialog") || document.querySelector("dialog[open]")) return
    const key = event.key.toLowerCase()
    if (key !== "z" && (key !== "y" || event.shiftKey)) return
    event.preventDefault()
    if (key === "y" || event.shiftKey) redo(view)
    else undo(view)
}

/** Replaces the text with a version that has other people's edits, keeping the caret and undo history. */
export function showText(view: EditorView, text: string) {
    view.dispatch({
        changes: textChanges(view.state.doc.toString(), text),
        annotations: [fromElsewhere.of(true), Transaction.addToHistory.of(false)],
    })
}

/** Appends "## HH:MM" at the end and puts the caret under it. */
export function insertTimestampHeading(view: EditorView, now = new Date()) {
    const { doc } = view.state
    const time = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
    const insert = `${doc.length > 0 && doc.lineAt(doc.length).length > 0 ? "\n" : ""}\n## ${time}\n\n`
    view.dispatch({ changes: { from: doc.length, insert }, selection: { anchor: doc.length + insert.length }, annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input" })
    view.focus()
}

/**
 * A quote's ">" is never shown, so text typed in front of it would break the quote unseen.
 * The caret goes behind it instead.
 */
const caretOutsideQuoteMarker = EditorState.transactionFilter.of(tr => {
    if (!tr.selection || tr.newSelection.ranges.length > 1 || !tr.newSelection.main.empty) return tr
    const { head } = tr.newSelection.main
    const line = tr.newDoc.lineAt(head)
    const prefix = linePrefix(line.text)
    if (prefix?.kind !== "quote" || head >= line.from + prefix.length || codeBlockLines(tr.newDoc).has(line.number)) return tr
    return [tr, { selection: { anchor: line.from + prefix.length }, sequential: true }]
})

/** Left from the start of a quote goes to the line above, past the hidden ">". */
const leaveQuote: Command = view => {
    const { doc, selection: { main } } = view.state
    const line = doc.lineAt(main.head)
    const prefix = linePrefix(line.text)
    if (!main.empty || prefix?.kind !== "quote" || main.head !== line.from + prefix.length || line.from === 0) return false
    view.dispatch({ selection: { anchor: line.from - 1 }, scrollIntoView: true, userEvent: "select" })
    return true
}

// Commands

const enter: Command = view => {
    const { state } = view
    const range = state.selection.main
    if (state.selection.ranges.length > 1 || !range.empty) return false
    const line = state.doc.lineAt(range.head)
    if (codeBlockLines(state.doc).has(line.number)) return false
    const next = continueList(line.text, range.head - line.from)
    if (next === null) return false
    const change = next === "" ? { from: line.from, to: line.to, insert: "" } : { from: range.head, insert: `\n${next}` }
    view.dispatch({ changes: change, selection: { anchor: change.from + change.insert.length }, annotations: isolateHistory.of("full"), scrollIntoView: true, userEvent: "input" })
    return true
}

/** Tab in a list. Elsewhere Tab keeps moving the focus, so the keyboard can leave the editor. */
function indentList(view: EditorView, direction: 1 | -1) {
    const { state } = view
    const changes: { from: number; to?: number; insert?: string }[] = []
    let inList = false
    for (let number = state.doc.lineAt(state.selection.main.from).number; number <= state.doc.lineAt(state.selection.main.to).number; number++) {
        const line = state.doc.line(number)
        const prefix = linePrefix(line.text)
        if (!prefix || !("indent" in prefix)) continue
        inList = true
        if (direction > 0) changes.push({ from: line.from, insert: "  " })
        else if (prefix.indent) changes.push({ from: line.from, to: line.from + Math.min(prefix.indent, 2) })
    }
    if (changes.length) view.dispatch({ changes, userEvent: direction > 0 ? "input.indent" : "delete.dedent" })
    return inList
}

const toggleWrap = (open: string, close = open): Command => view => {
    const { state } = view
    const size = open.length
    const end = close.length
    view.dispatch(state.changeByRange(range => {
        const wrapped = state.sliceDoc(range.from - size, range.from) === open && state.sliceDoc(range.to, range.to + end) === close
            // "*" inside "**" is bold, not italic.
            && !(size === 1 && state.sliceDoc(range.from - 2, range.from) === "**" && state.sliceDoc(range.from - 3, range.from) !== "***")
        return wrapped
            ? { changes: [{ from: range.from - size, to: range.from }, { from: range.to, to: range.to + end }], range: EditorSelection.range(range.from - size, range.to - size) }
            : { changes: [{ from: range.from, insert: open }, { from: range.to, insert: close }], range: EditorSelection.range(range.from + size, range.to + size) }
    }), { userEvent: "input", scrollIntoView: true })
    return true
}

async function completeNoteName(context: CompletionContext, noteNames: () => Promise<string[]>): Promise<CompletionResult | null> {
    const open = context.matchBefore(/\[\[[^[\]\n]*$/)
    if (!open) return null
    const names = await noteNames().catch(() => [])
    return {
        from: open.from + 2,
        options: names.map(name => ({
            label: name,
            apply: (view, completion, from, to) => {
                const end = view.state.sliceDoc(to, to + 2) === "]]" ? to + 2 : to
                view.dispatch({
                    changes: { from, to: end, insert: `${name}]]` }, selection: { anchor: from + name.length + 2 },
                    annotations: pickedCompletion.of(completion), userEvent: "input.complete",
                })
            },
        })),
        validFor: /^[^[\]\n]*$/,
    }
}

// Live preview

const TASKS: Record<TaskMark, { name: string; checked: string; symbol: string }> = {
    "_": { name: "todo", checked: "false", symbol: "" },
    "√": { name: "done", checked: "true", symbol: "✓" },
    "~": { name: "work", checked: "mixed", symbol: "~" },
    "X": { name: "stop", checked: "false", symbol: "✕" },
}

/** Drawn instead of a list line's marker: a bullet, or a checkbox that toggles the task. */
class MarkerWidget extends WidgetType {
    constructor(readonly indent: number, readonly mark: TaskMark | null) { super() }
    override eq(other: MarkerWidget) { return other.indent === this.indent && other.mark === this.mark }
    toDOM(view: EditorView) {
        const marker = document.createElement("span")
        marker.className = "marker"
        marker.style.paddingLeft = `${this.indent * INDENT_EM}em`
        if (!this.mark) {
            marker.textContent = "•"
            return marker
        }
        const task = TASKS[this.mark]
        const box = marker.appendChild(document.createElement("span"))
        box.className = `checkbox ${task.name}`
        box.dataset.symbol = task.symbol
        box.setAttribute("role", "checkbox")
        box.setAttribute("aria-checked", task.checked)
        box.setAttribute("aria-label", this.mark === "X" ? "Stopped task" : "Task")
        // Keep the focus where it is, so a tap doesn't open the phone's keyboard.
        box.addEventListener("mousedown", event => event.preventDefault())
        box.addEventListener("click", () => {
            const line = view.state.doc.lineAt(view.posAtDOM(marker))
            const prefix = linePrefix(line.text)
            if (prefix?.kind !== "task") return
            const from = line.from + prefix.at
            view.dispatch({ changes: { from, to: from + 1, insert: nextMark(prefix.mark) }, userEvent: "input" })
        })
        return marker
    }
    override ignoreEvent() { return true }
}

class ImageWidget extends WidgetType {
    constructor(readonly src: string, readonly alt: string) { super() }
    override eq(other: ImageWidget) { return other.src === this.src && other.alt === this.alt }
    toDOM(view: EditorView) {
        const image = document.createElement("img")
        image.src = this.src
        image.alt = this.alt
        image.addEventListener("load", () => view.requestMeasure())
        return image
    }
    override ignoreEvent() { return false }
}

const INDENT_EM = 0.6
const MARKER_EM = 1.4
const hidden = Decoration.replace({})

/** The attributes of a link's element, or null for an address that isn't safe to open. */
function linkAttributes(inline: Inline, resolveNote: NoteEditorOptions["resolveNote"]): Record<string, string> | null {
    const target = inline.target ?? ""
    if (inline.kind === "wiki") {
        const { path, exists } = resolveNote(target)
        return { href: noteUrl(path), "data-note": target, ...(exists ? {} : { class: "missing", title: "Not written yet. Click to create it." }) }
    }
    return /^(https?:\/\/|mailto:|\/(?!\/))/i.test(target) ? { href: target, rel: "noopener noreferrer" } : null
}

function lineDecorations(prefix: LinePrefix | null) {
    if (!prefix) return null
    if (!("indent" in prefix) || prefix.kind === "quote") return Decoration.line({ class: prefix.kind })
    const width = prefix.indent * INDENT_EM + MARKER_EM
    return Decoration.line({ class: `list ${prefix.kind}`, attributes: { style: `padding-left: ${width}em; text-indent: -${width}em` } })
}

function decorateInline(inline: Inline, line: string, offset: number, editing: boolean, resolveNote: NoteEditorOptions["resolveNote"], add: (from: number, to: number, decoration: Decoration) => void) {
    const from = offset + inline.from
    const to = offset + inline.to
    if (inline.kind === "image" && !editing && /^\/files\//.test(inline.target ?? "")) {
        add(from, to, Decoration.replace({ widget: new ImageWidget(inline.target!, line.slice(inline.textFrom, inline.textTo)) }))
        return
    }
    const isLink = ["wiki", "link", "image", "url"].includes(inline.kind)
    const attributes = isLink ? linkAttributes(inline, resolveNote) : null
    if (attributes) add(from, to, Decoration.mark({ tagName: "a", attributes }))
    else if (!isLink) add(from, to, Decoration.mark({ class: inline.kind }))
    // Without visible text or a working link, show the source instead.
    if (editing || inline.textFrom === inline.textTo || (isLink && !attributes)) return
    if (inline.textFrom > inline.from) add(from, offset + inline.textFrom, hidden)
    if (inline.to > inline.textTo) add(offset + inline.textTo, to, hidden)
}

const codeBlocks = new WeakMap<Text, Set<number>>()

/** Numbers of the lines inside ``` fences, fences included. */
function codeBlockLines(doc: Text): Set<number> {
    let lines = codeBlocks.get(doc)
    if (!lines) {
        lines = new Set()
        let open = false
        let number = 0
        for (const text of doc.iterLines()) {
            number++
            const fence = text.startsWith("```")
            if (open || fence) lines.add(number)
            if (fence) open = !open
        }
        codeBlocks.set(doc, lines)
    }
    return lines
}

function livePreview({ openLink, openNote, resolveNote }: NoteEditorOptions) {
    return ViewPlugin.fromClass(class {
        decorations: DecorationSet
        /** Quote markers: the caret skips them, and Backspace after one removes all of it. */
        atomic: DecorationSet
        /** Lines whose syntax shows: the ones with the caret or selection, while the editor has the focus. */
        private editing: Set<number>
        /** While the mouse is down the shown syntax stays as it was, so text doesn't shift under the pointer. */
        pointerDown = false
        private readonly onPointerUp = () => {
            if (!this.pointerDown) return
            this.pointerDown = false
            this.view.dispatch({})
        }

        constructor(private view: EditorView) {
            this.editing = this.editedLines(view)
            ;({ decorations: this.decorations, atomic: this.atomic } = this.build(view))
            window.addEventListener("mouseup", this.onPointerUp)
            window.addEventListener("dragend", this.onPointerUp)
        }

        destroy() {
            window.removeEventListener("mouseup", this.onPointerUp)
            window.removeEventListener("dragend", this.onPointerUp)
        }

        update(update: ViewUpdate) {
            if (!this.pointerDown || update.docChanged) this.editing = this.editedLines(update.view)
            ;({ decorations: this.decorations, atomic: this.atomic } = this.build(update.view))
        }

        editedLines(view: EditorView) {
            const lines = new Set<number>()
            if (!view.hasFocus) return lines
            const { doc, selection } = view.state
            for (const range of selection.ranges) {
                const last = doc.lineAt(range.to).number
                for (let number = doc.lineAt(range.from).number; number <= last; number++) lines.add(number)
            }
            return lines
        }

        build(view: EditorView) {
            const { doc } = view.state
            const code = codeBlockLines(doc)
            const ranges: Range<Decoration>[] = []
            const quotes: Range<Decoration>[] = []
            const add = (from: number, to: number, decoration: Decoration) => { if (to > from) ranges.push(decoration.range(from, to)) }
            for (const visible of view.visibleRanges) {
                for (let at = visible.from; at <= visible.to;) {
                    const line = doc.lineAt(at)
                    at = line.to + 1
                    if (code.has(line.number)) {
                        ranges.push(Decoration.line({ class: "code-block" }).range(line.from))
                        continue
                    }
                    const editing = this.editing.has(line.number)
                    // A bare ">" is an empty line of a quote, once it's no longer being typed.
                    const prefix = linePrefix(line.text) ?? (!editing && line.text === ">" ? { kind: "quote", length: 1, indent: 0 } as const : null)
                    const lineDecoration = lineDecorations(prefix)
                    if (lineDecoration) ranges.push(lineDecoration.range(line.from))
                    if (prefix) {
                        const end = line.from + prefix.length
                        if (prefix.kind === "quote") {
                            // The gray line down the side stands for the ">", also while editing.
                            add(line.from, end, hidden)
                            quotes.push(hidden.range(line.from, end))
                        } else if (prefix.kind === "task" && !editing) add(line.from, end, Decoration.replace({ widget: new MarkerWidget(prefix.indent, prefix.mark) }))
                        else if (prefix.kind === "bullet" && !editing) add(line.from, end, Decoration.replace({ widget: new MarkerWidget(prefix.indent, null) }))
                        else if (prefix.kind === "task") add(line.from, end, Decoration.mark({ class: `syntax ${TASKS[prefix.mark].name}` }))
                        else if ("indent" in prefix || editing) add(line.from, end, Decoration.mark({ class: "syntax" }))
                        else add(line.from, end, hidden)
                    }
                    for (const inline of parseInline(line.text, prefix?.length)) decorateInline(inline, line.text, line.from, editing, resolveNote, add)
                }
            }
            return { decorations: Decoration.set(ranges, true), atomic: Decoration.set(quotes) }
        }

        linkAt(event: MouseEvent) {
            if (event.button !== 0) return null
            const link = (event.target as HTMLElement).closest?.("a[href]")
            if (!link || !this.view.contentDOM.contains(link)) return null
            const modified = event.metaKey || event.ctrlKey
            // On a line being edited a plain click places the caret; Cmd+click still follows the link.
            if (!modified && this.editing.has(this.view.state.doc.lineAt(this.view.posAtDOM(link)).number)) return null
            return { href: link.getAttribute("href")!, note: link.getAttribute("data-note"), newTab: modified }
        }
    }, {
        decorations: plugin => plugin.decorations,
        provide: plugin => EditorView.atomicRanges.of(view => view.plugin(plugin)?.atomic ?? Decoration.none),
        eventHandlers: {
            mousedown(event) {
                if (this.linkAt(event)) {
                    event.preventDefault()
                    return true
                }
                this.pointerDown = true
                return false
            },
            click(event) {
                const link = this.linkAt(event)
                if (!link) return false
                event.preventDefault()
                if (link.note !== null) openNote(link.note, link.newTab)
                else openLink(link.href, link.newTab)
                return true
            },
        },
    })
}
