import { runInDurableObject } from "cloudflare:test"
import { exports } from "cloudflare:workers"
import { describe, expect, it } from "vitest"
import { app } from "../../app"
import { openDatabase } from "../../db"
import { KV } from "../../lib/kv"
import type { Ctx } from "../../lib/context"
import { recordTaskCompletion, tapHabit } from "../habits/service"
import { setNow, signIn, withCtx, type FakeFetch } from "../../test/helpers"
import type { GaleStore } from "../../store"
import { linkDevice } from "./service"
import type { TodaySummary } from "./schema"

const google: FakeFetch = url => {
    if (url.pathname.includes("/calendar/v3/")) {
        if (url.searchParams.get("singleEvents") === "false") return Response.json({ items: [] })
        expect(url.searchParams.get("timeMin")).toBe("2026-12-14T08:00:00.000Z") // midnight in Los Angeles
        return Response.json({
            items: [
                { id: "a", summary: "Holiday", start: { date: "2026-12-14" }, end: { date: "2026-12-15" } },
                { id: "b", summary: "Lunch", location: "Cafe", start: { dateTime: "2026-12-14T12:00:00-08:00" }, end: { dateTime: "2026-12-14T13:00:00-08:00" } },
                { id: "c", start: { dateTime: "2026-12-14T15:00:00-08:00" }, end: { dateTime: "2026-12-14T16:00:00-08:00" } },
                { id: "d", eventType: "workingLocation", summary: "Home", start: { date: "2026-12-14" }, end: { date: "2026-12-15" } },
            ],
        })
    }
    if (url.pathname.endsWith("/users/@me/lists")) return Response.json({ items: [{ id: "inbox", title: "Inbox" }] })
    if (url.pathname.endsWith("/lists/inbox/tasks")) {
        return Response.json({
            items: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, status: "needsAction", ...(i === 0 ? { due: "2026-12-14T00:00:00.000Z" } : {}) })),
        })
    }
    throw new Error(`Unexpected fetch to ${url}`)
}

const get = (ctx: Ctx, path: string, headers: Record<string, string> = {}) =>
    app.request(`https://gale.test/api/v1${path}`, { headers }, { ctx })

describe("today summary", () => {
    it("puts calendar, tasks and habits for Gale's today into one small answer", async () => {
        await withCtx(async ctx => {
            tapHabit(ctx, "yoga")
            for (const task of ["x", "y", "z"]) recordTaskCompletion(ctx, { list: "inbox", task })
            const { token } = await linkDevice(ctx, "Pixel")
            const response = await get(ctx, "/devices/today", { Authorization: `Bearer ${token}` })
            expect(response.status).toBe(200)
            const summary = await response.json() as TodaySummary
            expect(summary.day).toBe("2026-12-14")
            expect(summary.calendar.events).toEqual([
                { title: "Holiday", allDay: true, start: "2026-12-14", end: "2026-12-15" },
                { title: "Lunch", allDay: false, start: "2026-12-14T12:00:00-08:00", end: "2026-12-14T13:00:00-08:00", location: "Cafe" },
                { title: "(No title)", allDay: false, start: "2026-12-14T15:00:00-08:00", end: "2026-12-14T16:00:00-08:00" },
            ])
            expect(summary.tasks.open).toBe(12)
            expect(summary.tasks.items).toHaveLength(10)
            expect(summary.tasks.items[0]).toEqual({ title: "Task 0", due: "2026-12-14" })
            expect(summary.habits).toEqual({ streaks: { yoga: 1, live: 0 }, grow: 1, completedToday: 3, growGoal: 3 })
        }, { fake: google, connected: ["tasks", "calendar"], now: "2026-12-14T20:00:00Z" })
    })

    it("works before Google is connected", async () => {
        await withCtx(async ctx => {
            const { token } = await linkDevice(ctx, "Pixel")
            const summary = await (await get(ctx, "/devices/today", { Authorization: `Bearer ${token}` })).json() as TodaySummary
            expect(summary.calendar).toEqual({ connected: false, events: [] })
            expect(summary.tasks).toEqual({ connected: false, open: 0, items: [] })
        })
    })
})

describe("linked devices", () => {
    it("a signed-in browser links a device whose token reads only the summary, until unlinked", async () => {
        await withCtx(async ctx => {
            const cookie = await signIn(ctx)
            const linked = await app.request("https://gale.test/api/v1/devices", {
                method: "POST", headers: { "Content-Type": "application/json", ...cookie }, body: JSON.stringify({ name: " Pixel " }),
            }, { ctx })
            const device = await linked.json() as { id: string; name: string; token: string }
            expect(device.name).toBe("Pixel")
            expect(device.token).toMatch(/^gale_dev_[\w-]{43}$/)
            const bearer = { Authorization: `Bearer ${device.token}` }

            expect((await get(ctx, "/devices/today", bearer)).status).toBe(200)
            // The token opens nothing else.
            expect((await get(ctx, "/tasks", bearer)).status).toBe(401)
            expect((await get(ctx, "/devices", bearer)).status).toBe(401)
            expect((await get(ctx, "/devices/today", { Authorization: "Bearer gale_dev_wrong" })).status).toBe(401)
            expect((await get(ctx, "/devices/today")).status).toBe(401)

            setNow(ctx, "2026-12-14T21:00:00Z")
            const list = await (await get(ctx, "/devices", cookie)).json() as { devices: { id: string; lastUsedAt: number | null }[] }
            expect(list.devices).toEqual([{ id: device.id, name: "Pixel", createdAt: Date.parse("2026-12-14T20:00:00Z"), lastUsedAt: Date.parse("2026-12-14T20:00:00Z") }])
            // Only the hash is stored.
            expect(JSON.stringify(ctx.kv.list("device."))).not.toContain(device.token)

            const unlinked = await app.request(`https://gale.test/api/v1/devices/${device.id}`, { method: "DELETE", headers: cookie }, { ctx })
            expect(unlinked.status).toBe(200)
            expect((await get(ctx, "/devices/today", bearer)).status).toBe(401)
        })
    })

    it("reaches the summary through the real Worker, past the agents' OAuth", async () => {
        const stub = exports.GaleStore.getByName("gale") as DurableObjectStub<GaleStore>
        const token = await runInDurableObject(stub, async (_instance, state) => {
            const db = openDatabase(state.storage)
            const ctx = { db, kv: new KV(db), now: () => new Date() } as unknown as Ctx
            return (await linkDevice(ctx, "Pixel")).token
        })
        const worker = exports.default as { fetch(request: Request): Promise<Response> }
        const response = await worker.fetch(new Request("https://gale.test/api/v1/devices/today", { headers: { Authorization: `Bearer ${token}` } }))
        expect(response.status).toBe(200)
        expect((await response.json() as TodaySummary).timeZone).toBe("America/Los_Angeles")
    })
})
