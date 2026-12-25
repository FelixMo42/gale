import { describe, expect, it } from "vitest"
import { setNow, withCtx } from "../../test/helpers"
import { appendToNote, backlinks, fullGraph, listNotes, listRevisions, mergeNote, missingNotes, moveNote, noteGraph, readNote, readRevision, restoreRevision, searchNotes, writeNote } from "./service"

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

    it("sends a link to the note in the same folder first, then to one in any folder", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "backlog/democracy.md", "Links")
            writeNote(ctx, "notes/democracy.md", "# Democracy")
            writeNote(ctx, "notes/voting.md", "[[Democracy]] and [[Tall]]")
            writeNote(ctx, "backlog/tall.md", "[[democracy]]")
            expect(backlinks(ctx, "notes/democracy.md").map(n => n.path)).toEqual(["notes/voting.md"])
            expect(backlinks(ctx, "backlog/democracy.md").map(n => n.path)).toEqual(["backlog/tall.md"])
            expect(backlinks(ctx, "backlog/tall.md").map(n => n.path)).toEqual(["notes/voting.md"])
        })
    })

    it("titles backlinks with the note's heading, or its file name", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "notes/a_plan.md", "intro\n# The Plan \n## Part\n[[target]]")
            writeNote(ctx, "notes/loose_ideas.md", "## Part\n[[target]]")
            expect(backlinks(ctx, "notes/target.md").map(n => n.title)).toEqual(["The Plan", "loose ideas"])
        })
    })

    it("lists links to notes that aren't written yet, until they are", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "notes/democracy.md", "[[Fair: what is it?]] [[notes/quotes]] [[../bad]] [[democracy]]")
            writeNote(ctx, "notes/voting.md", "[[fair: what is it?]]")
            writeNote(ctx, "backlog/idle.md", "[[Someday]]")
            const fair = { path: "notes/fair:_what_is_it?.md", name: "Fair: what is it?", linked_from: ["notes/democracy.md", "notes/voting.md"] }
            expect(missingNotes(ctx, "notes/")).toEqual([fair, { path: "notes/quotes.md", name: "notes/quotes", linked_from: ["notes/democracy.md"] }])
            expect(missingNotes(ctx).map(n => n.path)).toContain("backlog/someday.md")
            expect(backlinks(ctx, fair.path).map(n => n.path)).toEqual(fair.linked_from)
            writeNote(ctx, "notes/quotes.md", "")
            expect(missingNotes(ctx, "notes/")).toEqual([fair])
        })
    })

    it("maps every note connected to one, in either direction", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "notes/a.md", "[[b]] [[b]]")
            writeNote(ctx, "notes/b.md", "[[New idea]]")
            writeNote(ctx, "notes/c.md", "[[a]]")
            writeNote(ctx, "notes/island.md", "[[elsewhere]]")
            const graph = noteGraph(ctx, "notes/b.md")
            expect(graph.nodes).toEqual([
                { path: "notes/b.md", name: "b", exists: true },
                { path: "notes/a.md", name: "a", exists: true },
                { path: "notes/new_idea.md", name: "New idea", exists: false },
                { path: "notes/c.md", name: "c", exists: true },
            ])
            expect(graph.links).toEqual([
                { from: "notes/a.md", to: "notes/b.md" },
                { from: "notes/b.md", to: "notes/new_idea.md" },
                { from: "notes/c.md", to: "notes/a.md" },
            ])
            expect(noteGraph(ctx, "notes/b.md", 2).nodes.map(n => n.path)).toEqual(["notes/b.md", "notes/a.md"])
            expect(noteGraph(ctx, "notes/alone.md")).toEqual({ nodes: [{ path: "notes/alone.md", name: "alone", exists: false }], links: [] })
        })
    })

    it("graphs every linked note, and unlinked ones in notes/", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "notes/a.md", "[[New idea]]")
            writeNote(ctx, "notes/alone.md", "")
            writeNote(ctx, "backlog/idle.md", "[[a]]")
            writeNote(ctx, "backlog/unlinked.md", "")
            const graph = fullGraph(ctx)
            expect(graph.nodes).toHaveLength(4)
            expect(graph.nodes).toEqual(expect.arrayContaining([
                { path: "notes/a.md", name: "a", exists: true },
                { path: "notes/alone.md", name: "alone", exists: true },
                { path: "backlog/idle.md", name: "idle", exists: true },
                { path: "notes/new_idea.md", name: "New idea", exists: false },
            ]))
            expect(graph.links).toEqual([
                { from: "backlog/idle.md", to: "notes/a.md" },
                { from: "notes/a.md", to: "notes/new_idea.md" },
            ])
        })
    })

    it("moves a note with its history and search entry", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "ideas.md", "v1")
            const { updated_at } = writeNote(ctx, "ideas.md", "pumpkins")
            setNow(ctx, "2026-12-14T21:00:00Z")
            expect(moveNote(ctx, "ideas.md", "notes/ideas.md").note).toEqual({ path: "notes/ideas.md", content: "pumpkins", updated_at, exists: true })
            expect(listNotes(ctx).map(n => n.path)).toEqual(["notes/ideas.md"])
            expect(listRevisions(ctx, "notes/ideas.md")).toHaveLength(1)
            expect(searchNotes(ctx, "pumpkins").map(hit => hit.path)).toEqual(["notes/ideas.md"])
        })
    })

    it("only moves onto a note with the same text", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "a.md", "same")
            writeNote(ctx, "notes/a.md", "different")
            expect(() => moveNote(ctx, "a.md", "notes/a.md")).toThrow("already a different note")
            expect(() => moveNote(ctx, "a.md", "a.md")).toThrow("already there")
            expect(() => moveNote(ctx, "gone.md", "b.md")).toThrow("doesn't exist")
            expect(readNote(ctx, "a.md").content).toBe("same")
            writeNote(ctx, "notes/a.md", "same")
            moveNote(ctx, "a.md", "notes/a.md")
            expect(listNotes(ctx).map(n => n.path)).toEqual(["notes/a.md"])
        })
    })

    it("rewrites only the links a move would break", async () => {
        await withCtx(ctx => {
            writeNote(ctx, "a.md", "[[plan]] [[unwritten]]")
            writeNote(ctx, "x/plan.md", "")
            writeNote(ctx, "notes/plan.md", "")
            writeNote(ctx, "b.md", "[[A]]")
            writeNote(ctx, "notes/b.md", "[[a]]")
            writeNote(ctx, "life/c.md", "[[a]] [[life/a]]")
            writeNote(ctx, "life/a.md", "")
            writeNote(ctx, "d.md", "[[life/a]]")
            expect(moveNote(ctx, "a.md", "notes/a.md").links_updated_in).toEqual(["b.md", "notes/a.md"])
            // [[a]] in b.md would now mean life/a, and [[plan]] in the moved note would mean notes/plan.
            expect(readNote(ctx, "b.md").content).toBe("[[notes/a]]")
            expect(backlinks(ctx, "notes/a.md").map(n => n.path)).toEqual(["b.md", "notes/b.md"])
            expect(readNote(ctx, "notes/a.md").content).toBe("[[x/plan]] [[unwritten]]")
            expect(moveNote(ctx, "life/a.md", "life/z.md").links_updated_in).toEqual(["d.md", "life/c.md"])
            expect(readNote(ctx, "life/c.md").content).toBe("[[life/z]] [[life/z]]")
        })
    })
})
