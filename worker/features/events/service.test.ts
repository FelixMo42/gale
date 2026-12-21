import { describe, expect, it } from "vitest"
import { app } from "../../app"
import { setNow, signIn, withCtx, type FakeFetch } from "../../test/helpers"
import { addFeed, dismissEvent, getEvents, listFeeds, removeFeed, restoreEvent, updateFeed } from "./service"

const calendar = (name: string, ...events: [uid: string, title: string, start: string][]) => [
    "BEGIN:VCALENDAR", "VERSION:2.0", `X-WR-CALNAME:${name}`,
    ...events.flatMap(([uid, title, start]) => ["BEGIN:VEVENT", `UID:${uid}`, `SUMMARY:${title}`, `DTSTART:${start}`, "END:VEVENT"]),
    "END:VCALENDAR",
].join("\r\n")

/** Serves feeds by URL; `down` makes a feed fail. */
function feeds(files: Record<string, string>, calls: string[] = [], down = new Set<string>()): FakeFetch {
    return url => {
        calls.push(url.toString())
        if (down.has(url.toString())) return new Response("oops", { status: 500 })
        const body = files[url.toString()]
        return body === undefined ? new Response("not found", { status: 404 }) : new Response(body, { headers: { "content-type": "text/calendar" } })
    }
}

const LUMA = "https://api.lu.ma/ics/get?entity=calendar&id=cal-1"
const MEETUP = "https://www.meetup.com/climbers/events/ical/"

describe("event feeds", () => {
    it("adds feeds after checking them, and merges their events in order", async () => {
        const calls: string[] = []
        const fake = feeds({
            [LUMA]: calendar("SF Tech Events", ["1", "AI demo night", "20261220T030000Z"], ["2", "Old news", "20261201T030000Z"]),
            [MEETUP]: calendar("Climbers", ["x", "Bouldering", "20261219T180000Z"], ["y", "AI Demo Night!", "20261220T030000Z"]),
            "https://example.com/page": "<html></html>",
        }, calls)
        await withCtx(async ctx => {
            const luma = await addFeed(ctx, { url: LUMA })
            expect(luma).toMatchObject({ name: "SF Tech Events", count: 2, fetchedAt: Date.parse("2026-12-14T20:00:00Z") })
            const meetup = await addFeed(ctx, { url: MEETUP.replace("https://", "webcal://"), name: "Climbing" })
            expect(meetup.url).toBe(MEETUP)
            expect(meetup.color).not.toBe(luma.color)
            await expect(addFeed(ctx, { url: MEETUP })).rejects.toThrow("already added")
            await expect(addFeed(ctx, { url: "https://example.com/page" })).rejects.toThrow("iCalendar")
            await expect(addFeed(ctx, { url: "ftp://example.com/x.ics" })).rejects.toThrow("https://")

            const result = await getEvents(ctx)
            expect(result.from).toBe("2026-12-14")
            // The same event from two feeds is listed once, under both.
            expect(result.events.map(e => [e.title, e.feeds])).toEqual([
                ["Bouldering", [meetup.id]],
                ["AI demo night", [luma.id, meetup.id]],
            ])
            // Copies under 30 minutes old aren't fetched again.
            expect(calls.filter(url => url === LUMA)).toHaveLength(1)
        }, { fake })
    })

    it("keeps showing the last copy when a feed fails, and says why", async () => {
        const down = new Set<string>()
        const fake = feeds({ [LUMA]: calendar("Luma", ["1", "Party", "20261220T030000Z"]) }, [], down)
        await withCtx(async ctx => {
            const feed = await addFeed(ctx, { url: LUMA })
            down.add(LUMA)
            setNow(ctx, "2026-12-14T21:00:00Z")
            const result = await getEvents(ctx)
            expect(result.events.map(e => e.title)).toEqual(["Party"])
            expect(result.feeds[0]).toMatchObject({ id: feed.id, error: expect.stringContaining("500"), fetchedAt: Date.parse("2026-12-14T20:00:00Z") })
            down.delete(LUMA)
            const again = await getEvents(ctx, { refresh: true })
            expect(again.feeds[0]!.error).toBeUndefined()
        }, { fake })
    })

    it("renames, recolors and removes feeds", async () => {
        const fake = feeds({ [LUMA]: calendar("Luma", ["1", "Party", "20261220T030000Z"]) })
        await withCtx(async ctx => {
            const feed = await addFeed(ctx, { url: LUMA })
            expect(await updateFeed(ctx, feed.id, { name: "Parties", color: "#123456" })).toMatchObject({ name: "Parties", color: "#123456", count: 1 })
            await expect(updateFeed(ctx, feed.id, { color: "red" })).rejects.toThrow("#4f86f7")
            removeFeed(ctx, feed.id)
            expect(listFeeds(ctx)).toEqual([])
            expect((await getEvents(ctx)).events).toEqual([])
            expect(() => removeFeed(ctx, feed.id)).toThrow("no such")
        }, { fake })
    })

    it("serves the events page API to a signed-in browser", async () => {
        const fake = feeds({ [LUMA]: calendar("Luma", ["1", "Party", "20261220T030000Z"]) })
        await withCtx(async ctx => {
            const cookie = await signIn(ctx)
            const json = { "Content-Type": "application/json", ...cookie }
            const added = await app.request("https://gale.test/api/v1/events/feeds", { method: "POST", headers: json, body: JSON.stringify({ url: LUMA }) }, { ctx })
            expect(added.status).toBe(200)
            const events = await app.request("https://gale.test/api/v1/events?days=30", { headers: cookie }, { ctx })
            expect(await events.json()).toMatchObject({ days: 30, events: [{ title: "Party", start: "2026-12-20T03:00:00.000Z" }] })
            const bad = await app.request("https://gale.test/api/v1/events/feeds", { method: "POST", headers: json, body: JSON.stringify({ url: "nope" }) }, { ctx })
            expect(bad.status).toBe(400)
            expect((await app.request("https://gale.test/api/v1/events", {}, { ctx })).status).toBe(401)
        }, { fake })
    })

    it("dismisses an event in every feed that lists it, and restores it", async () => {
        const fake = feeds({
            [LUMA]: calendar("Luma", ["1", "Party", "20261220T030000Z"], ["2", "Talk", "20261221T030000Z"]),
            [MEETUP]: calendar("Meetup", ["x", "party", "20261220T030000Z"]),
        })
        await withCtx(async ctx => {
            await addFeed(ctx, { url: LUMA })
            await addFeed(ctx, { url: MEETUP })
            dismissEvent(ctx, { title: "Party", start: "2026-12-20T03:00:00.000Z" })
            expect((await getEvents(ctx)).events.map(e => e.title)).toEqual(["Talk"])
            expect((await getEvents(ctx, { includeDismissed: true })).events.map(e => [e.title, e.dismissed])).toEqual([["Party", true], ["Talk", undefined]])
            expect(() => dismissEvent(ctx, { title: "Party", start: "tomorrow" })).toThrow("start")
            restoreEvent(ctx, { title: "Party", start: "2026-12-20T03:00:00.000Z" })
            expect((await getEvents(ctx)).events.map(e => e.title)).toEqual(["Party", "Talk"])
        }, { fake })
    })
})
