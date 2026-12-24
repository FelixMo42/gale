import { mergeText, normalizeNewlines } from "../../../shared/merge"

type Saved = { content: string }

export type NoteSyncOptions<T extends Saved> = {
    read(): Promise<T>
    /** Saves an edit of `base`. The Worker merges it if the note changed since, and answers with the result. */
    write(content: string, base: string): Promise<T>
    /** Sends a last save while the page is going away. */
    writeOnExit(content: string, base: string): void
    /** The editor's text. */
    getText(): string
    /** Shows text that includes someone else's edits. */
    setText(text: string): void
    /** Called with every version the Worker sends. */
    onSaved(note: T): void
    onError(message: string | null): void
}

const SAVE_DELAY_MS = 600
const RETRY_DELAY_MS = 5000

/**
 * Keeps an open note and the Worker's copy the same: saves shortly after each edit, one save
 * at a time, and merges in edits made elsewhere (an agent, another device).
 */
export class NoteSync<T extends Saved> {
    /** The Worker's text, as last heard. */
    private base: string
    private timer: ReturnType<typeof setTimeout> | undefined
    private dirty = false
    private busy = false
    private closed = false
    /** The text after the last edit, kept because the editor is gone by the time a closing save runs. */
    private text: string

    /** The text being saved right now. */
    private sending: string | undefined
    /** Texts that may have been saved without us hearing back (a lost connection, a page exit). */
    private unconfirmed: string[] = []

    /** `base` is the Worker's text that the editor's text started from. */
    constructor(base: string, private options: NoteSyncOptions<T>) {
        this.base = normalizeNewlines(base)
        this.text = this.base
    }

    /** Call after every edit. */
    edited() {
        this.text = this.options.getText()
        this.dirty = true
        this.schedule(SAVE_DELAY_MS)
    }

    /** Saves now if there is anything to save. */
    async save(): Promise<void> {
        clearTimeout(this.timer)
        if (!this.dirty || this.busy) return
        const sent = this.text
        this.dirty = false
        this.busy = true
        this.sending = sent
        try {
            if (this.unconfirmed.length) {
                // Without this, our own earlier text would look like someone else's edit and be merged in twice.
                const current = normalizeNewlines((await this.options.read()).content)
                if (this.unconfirmed.includes(current)) this.base = current
                this.unconfirmed = []
            }
            const note = await this.options.write(sent, this.base)
            this.receive(note, sent)
            this.options.onError(null)
        } catch (error) {
            this.dirty = true
            this.unconfirmed.push(sent)
            this.options.onError(error instanceof Error ? error.message : "Couldn’t save.")
            // Closed notes get no second try: nothing is left to show the error or stop the retries.
            if (!this.closed) this.schedule(RETRY_DELAY_MS)
            return
        } finally {
            this.busy = false
            this.sending = undefined
        }
        if (this.dirty) await (this.closed ? this.save() : this.schedule(SAVE_DELAY_MS))
    }

    /** Picks up edits made elsewhere. */
    async refresh() {
        if (this.busy || this.dirty || this.closed) return
        this.busy = true
        try {
            const base = this.base
            this.receive(await this.options.read(), base)
        } catch {
            // Offline or signed out: the next refresh or save will tell.
        } finally {
            this.busy = false
        }
        if (this.dirty) await (this.closed ? this.save() : this.schedule(SAVE_DELAY_MS))
    }

    /** The page may be going away: send unsaved text without waiting for the answer. */
    exit() {
        if (!this.dirty && this.sending === undefined) return
        this.options.writeOnExit(this.text, this.dirty ? this.sending ?? this.base : this.base)
        // The page can come back from the browser's cache, so the text stays unsaved until a normal save confirms it.
        this.unconfirmed.push(this.text)
    }

    /** The editor is closing. Unsaved text is still saved. */
    close() {
        this.closed = true
        void this.save()
    }

    /** The Worker has `note`; the last text both sides shared was `common`. */
    private receive(note: T, common: string) {
        const content = normalizeNewlines(note.content)
        this.base = content
        this.options.onSaved(note)
        const text = mergeText(common, this.text, content)
        if (text !== this.text) {
            this.text = text
            if (!this.closed) this.options.setText(text)
        }
        this.dirty = text !== content
    }

    private schedule(delay: number) {
        clearTimeout(this.timer)
        this.timer = setTimeout(() => void this.save(), delay)
    }
}
