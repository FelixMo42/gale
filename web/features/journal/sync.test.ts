import { beforeEach, afterEach, expect, it, vi } from "vitest"
import { mergeText } from "../../../shared/merge"
import { NoteSync } from "./sync"

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** An editor and a Worker that merges like mergeNote. */
function setup(text: string) {
    const world = {
        server: text, editor: text, error: null as string | null, writes: 0,
        /** Runs while a save is on its way. */
        during: null as (() => void) | null,
        fail: null as "before" | "after" | null,
    }
    const write = (content: string, base: string) => { world.server = mergeText(base, content, world.server) }
    const sync = new NoteSync(text, {
        read: async () => ({ content: world.server }),
        write: async (content, base) => {
            world.writes++
            world.during?.()
            world.during = null
            const fail = world.fail
            world.fail = null
            if (fail === "before") throw new Error("offline")
            write(content, base)
            if (fail === "after") throw new Error("lost answer")
            return { content: world.server }
        },
        writeOnExit: write,
        getText: () => world.editor,
        setText: next => { world.editor = next },
        onSaved: () => {},
        onError: message => { world.error = message },
    })
    const type = (next: string) => { world.editor = next; sync.edited() }
    return { world, sync, type }
}

it("saves once after typing stops", async () => {
    const { world, type } = setup("a")
    type("ab"); type("abc")
    await vi.advanceTimersByTimeAsync(1000)
    expect(world).toMatchObject({ server: "abc", writes: 1 })
})

it("shows and keeps an agent's edit", async () => {
    const { world, sync, type } = setup("abc")
    world.server = "abc\nagent"
    type("abcd")
    await vi.advanceTimersByTimeAsync(1000)
    expect(world).toMatchObject({ server: "abcd\nagent", editor: "abcd\nagent" })
    world.server += "\nagain"
    await sync.refresh()
    expect(world.editor).toBe("abcd\nagent\nagain")
    await vi.advanceTimersByTimeAsync(1000)
    expect(world.writes).toBe(1)
})

it("keeps text typed while a save is on its way", async () => {
    const { world, type } = setup("abc")
    world.during = () => { world.server = "abc\nagent"; type("abcde") }
    type("abcd")
    await vi.advanceTimersByTimeAsync(3000)
    expect(world).toMatchObject({ server: "abcde\nagent", editor: "abcde\nagent" })
})

it.each(["before", "after"] as const)("retries a save that failed %s reaching the Worker, without doubling the text", async fail => {
    const { world, type } = setup("abc")
    world.fail = fail
    type("abcd")
    await vi.advanceTimersByTimeAsync(700)
    expect(world.error).toBeTruthy()
    type("abcde")
    await vi.advanceTimersByTimeAsync(10_000)
    expect(world).toMatchObject({ server: "abcde", editor: "abcde", error: null })
})

it("doesn't double text when the page exits and comes back", async () => {
    const { world, sync, type } = setup("abc")
    type("abcd")
    sync.exit()
    expect(world.server).toBe("abcd")
    type("abcde")
    await vi.advanceTimersByTimeAsync(1000)
    expect(world).toMatchObject({ server: "abcde", editor: "abcde" })
})

it("saves what's left when the note closes, even during another save", async () => {
    const { world, sync, type } = setup("abc")
    world.during = () => { type("abcde"); sync.close() }
    type("abcd")
    await vi.advanceTimersByTimeAsync(1000)
    expect(world.server).toBe("abcde")
})
