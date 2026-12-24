import { describe, expect, it } from "vitest"
import { AGENT_HEADER, app } from "./app"
import type { Ctx } from "./lib/context"
import { withCtx } from "./test/helpers"
import { parseMcp } from "./test/mcp"

const AGENT = JSON.stringify({ clientId: "client", clientName: "Test agent" })

/** Sends one JSON-RPC request to /mcp as an OAuth-checked agent and returns its result. */
async function mcp(ctx: Ctx, method: string, params?: unknown) {
    const response = await app.request("https://gale.test/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", [AGENT_HEADER]: AGENT },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    }, { ctx })
    expect(response.status).toBe(200)
    return parseMcp(await response.text())
}

const call = async (ctx: Ctx, name: string, args: Record<string, unknown> = {}) => {
    const result = await mcp(ctx, "tools/call", { name, arguments: args }) as { content: { text: string }[]; isError?: boolean }
    const text = result.content[0]!.text
    return { isError: !!result.isError, text, json: () => JSON.parse(text) }
}

describe("MCP server", () => {
    it("needs an agent the Worker verified", () => withCtx(async ctx => {
        const response = await app.request("https://gale.test/mcp", {
            method: "POST", headers: { "content-type": "application/json" }, body: "{}",
        }, { ctx })
        expect(response.status).toBe(401)
    }))

    it("lists every feature's tools", () => withCtx(async ctx => {
        const { tools } = await mcp(ctx, "tools/list") as { tools: { name: string }[] }
        expect(tools.map(t => t.name)).toEqual(expect.arrayContaining([
            "get_today", "search_notes", "read_note", "write_note", "append_to_note", "move_note", "restore_note_revision",
            "list_tasks", "create_task", "list_events", "create_event", "get_habits", "record_habit",
            "read_inbox", "list_images", "upload_image", "delete_image",
            "list_feed_events", "list_event_feeds", "add_event_feed", "update_event_feed", "remove_event_feed", "dismiss_feed_event", "restore_feed_event",
        ]))
    }))

    it("says what day it is in Felix's time zone", () => withCtx(async ctx => {
        const today = (await call(ctx, "get_today")).json()
        expect(today).toMatchObject({ today: "2026-12-14", weekday: "Monday", time: "12:00", utcOffset: "-08:00", you: "Test agent" })
    }))

    it("writes and finds notes, keeping each version", () => withCtx(async ctx => {
        await call(ctx, "write_note", { path: "ideas.md", content: "# Ideas\n\nA garden of pumpkins" })
        await call(ctx, "append_to_note", { path: "ideas.md", text: "And sunflowers" })
        const note = (await call(ctx, "read_note", { path: "ideas.md" })).json()
        expect(note.content).toBe("# Ideas\n\nA garden of pumpkins\nAnd sunflowers")
        expect((await call(ctx, "search_notes", { query: "pumpkins" })).text).toContain("ideas.md")
        const history = (await call(ctx, "note_history", { path: "ideas.md" })).json() as { id: number; source: string }[]
        expect(history.map(r => r.source)).toContain("agent")
    }))

    it("moves a note into a folder", () => withCtx(async ctx => {
        await call(ctx, "write_note", { path: "ideas.md", content: "# Ideas" })
        const moved = await call(ctx, "move_note", { from: "ideas.md", to: "notes/ideas.md" })
        expect(moved.json()).toMatchObject({ note: { path: "notes/ideas.md", content: "# Ideas" }, links_updated_in: [] })
        expect((await call(ctx, "read_note", { path: "ideas.md" })).json().exists).toBe(false)
        expect((await call(ctx, "move_note", { from: "ideas.md", to: "notes/ideas.md" })).isError).toBe(true)
    }))

    it("returns readable errors and states the agent can act on", () => withCtx(async ctx => {
        const badPath = await call(ctx, "write_note", { path: "settings", content: "x" })
        expect(badPath.isError).toBe(true)
        const tasks = await call(ctx, "list_tasks")
        expect(badPath.text).toContain("ending in .md")
        // Google isn't connected in tests: tools say so instead of failing.
        expect(tasks.json()).toMatchObject({ connected: false, tasks: [] })
    }))

    it("uploads images from base64", () => withCtx(async ctx => {
        const name = `t${crypto.randomUUID().slice(0, 8)}-dot.png`
        const png = btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0))
        const saved = await call(ctx, "upload_image", { name, data_base64: `data:image/png;base64,${png}` })
        expect(saved.isError).toBe(false)
        expect(saved.json()).toMatchObject({ name, size: 9 })
        expect((await call(ctx, "upload_image", { name })).isError).toBe(true)
    }))

    it("subscribes to event feeds and lists their events", () => withCtx(async ctx => {
        const feed = await call(ctx, "add_event_feed", { url: "webcal://example.com/events.ics" })
        expect(feed.json()).toMatchObject({ name: "Shows", url: "https://example.com/events.ics", count: 1 })
        const events = (await call(ctx, "list_feed_events", { days: 14 })).json()
        expect(events.events).toMatchObject([{ title: "Gig", start: "2026-12-20T04:00:00.000Z" }])
        await call(ctx, "dismiss_feed_event", { title: "Gig", start: "2026-12-20T04:00:00.000Z" })
        expect((await call(ctx, "list_feed_events", { days: 14 })).json().events).toEqual([])
        expect((await call(ctx, "list_feed_events", { days: 14, include_dismissed: true })).json().events).toMatchObject([{ title: "Gig", dismissed: true }])
        expect((await call(ctx, "add_event_feed", { url: "not a url" })).isError).toBe(true)
        expect((await call(ctx, "remove_event_feed", { id: "nope" })).isError).toBe(true)
    }, {
        fake: () => new Response(["BEGIN:VCALENDAR", "X-WR-CALNAME:Shows", "BEGIN:VEVENT", "UID:g", "SUMMARY:Gig", "DTSTART:20261220T040000Z", "END:VEVENT", "END:VCALENDAR"].join("\r\n")),
    }))
})
