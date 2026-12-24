import { describe, expect, it } from "vitest"
import { setNow, withCtx } from "../../test/helpers"
import { appendToNote, backlinks, listNotes, listRevisions, mergeNote, readNote, readRevision, restoreRevision, searchNotes, writeNote } from "./service"

describe("journal", () => {
    it("starts missing diary notes from a dated template", async () => {
        const note = await withCtx(ctx => readNote(ctx, "diary/2026-12-14.md"))
        expect(note).toEqual({ path: "diary/2026-12-14.md", content: "# December 14th, 2026\n\n", updated_at: 0, exists: false })
    })

    it("rejects paths that escape the journal", async () => {
        await withCtx(ctx => {
            expect(() => readNote(ctx, "../secrets.md")).toThrow("relative path")
            expect(() => readNote(ctx, "/abs.md")).toThrow("relative path")
            expect(() => readNote(ctx, "notes.txt")).toThrow("relative path")
        })
    })

    it("keeps the previous version when a note is overwritten, at most every 10 minutes per source", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "ideas.md", "v1")
            writeNote(ctx, "ideas.md", "v2")
            writeNote(ctx, "ideas.md", "v3") // within the window: no new revision
            setNow(ctx, "2026-12-14T21:00:00Z")
            writeNote(ctx, "ideas.md", "v4")
            appendToNote(ctx, "ideas.md", "agent line") // a different source always keeps a revision
            expect(readNote(ctx, "ideas.md").content).toBe("v4\nagent line")
            const revisions = listRevisions(ctx, "ideas.md")
            expect(revisions.map(r => r.source)).toEqual(["agent", "web", "web"])

            restoreRevision(ctx, "ideas.md", revisions.at(-1)!.id)
            expect(readNote(ctx, "ideas.md").content).toBe("v1")
        })
    })

    it("refuses a stale write when asked to check", async () => {
        await withCtx(ctx => {
            const note = writeNote(ctx, "a.md", "one")
            setNow(ctx, "2026-12-14T20:00:01Z")
            writeNote(ctx, "a.md", "two")
            expect(() => writeNote(ctx, "a.md", "three", "agent", note.updated_at)).toThrow("changed since you opened it")
        })
    })

    it("searches contents with prefix matching and lists notes by folder", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "diary/2026-12-13.md", "Went climbing with Kate")
            writeNote(ctx, "blog/ideas.md", "Write about climbing gyms")
            writeNote(ctx, "blog/other.md", "Nothing here")
            expect(searchNotes(ctx, "climb").map(hit => hit.path).sort()).toEqual(["blog/ideas.md", "diary/2026-12-13.md"])
            expect(searchNotes(ctx, "climbing kate")[0]).toMatchObject({ path: "diary/2026-12-13.md", snippet: expect.stringContaining("[climbing]") })
            writeNote(ctx, "blog/ideas.md", "Rewritten")
            expect(searchNotes(ctx, "gyms")).toEqual([])
            expect(listNotes(ctx, "blog/").map(note => note.path)).toEqual(["blog/ideas.md", "blog/other.md"])
        })
    })

    it("finds notes that link here with [[wiki links]]", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "blog/ideas.md", "See [[Reading List]]")
            writeNote(ctx, "diary/2026-12-13.md", "Added to [[reading_list]] and [[other]]")
            writeNote(ctx, "reading_list.md", "Books")
            expect(backlinks(ctx, "reading_list.md").map(n => n.path)).toEqual(["blog/ideas.md", "diary/2026-12-13.md"])
        })
    })

    it("merges an edit that started from an older version, and keeps the other version", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "a.md", "one\ntwo")
            writeNote(ctx, "a.md", "one\ntwo\nfrom an agent", "agent")
            expect(mergeNote(ctx, "a.md", "one!\ntwo", "one\ntwo").content).toBe("one!\ntwo\nfrom an agent")
            const revisions = listRevisions(ctx, "a.md").map(({ id }) => readRevision(ctx, "a.md", id).content)
            expect(revisions).toContain("one\ntwo\nfrom an agent")
            // An edit of the current version replaces it.
            expect(mergeNote(ctx, "a.md", "new", "one!\ntwo\nfrom an agent").content).toBe("new")
        })
    })

    it("saves the first edit of a missing note, also over a deleted one", async () => {
        await withCtx(ctx => {
            const template = readNote(ctx, "diary/2026-12-14.md").content
            expect(mergeNote(ctx, "diary/2026-12-14.md", `${template}Hi`, template).content).toBe("# December 14th, 2026\n\nHi")
            expect(mergeNote(ctx, "gone.md", "kept text", "text").content).toBe("kept text")
        })
    })

    it("doesn't mistake Windows line endings for someone else's edit", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "a.md", "one\r\ntwo", "import")
            expect(mergeNote(ctx, "a.md", "one\ntwo!", "one\ntwo").content).toBe("one\ntwo!")
        })
    })
})
