import { describe, expect, it } from "vitest"
import { withCtx, type FakeFetch } from "../../test/helpers"
import type { CalendarEvent } from "./schema"
import { cachedEvents, createEvent, deleteEvent, eventPayload, getEvents, updateEvent } from "./service"

const base = { id: "abcde", summary: "Lunch", all_day: false }

describe("calendar payloads", () => {
    it("stores all-day end dates exclusively", () => {
        expect(eventPayload({ ...base, all_day: true, start: "2026-12-14", end: "2026-12-15" }))
            .toMatchObject({ start: { date: "2026-12-14" }, end: { date: "2026-12-16" } })
    })
    it("rejects reversed, invalid or zone-less times", () => {
        expect(() => eventPayload({ ...base, start: "2026-12-14T12:00:00Z", end: "2026-12-14T11:00:00Z" })).toThrow("end must be after")
        expect(() => eventPayload({ ...base, start: "2026-12-14T12:00", end: "2026-12-14T13:00" })).toThrow("Choose valid start and end times")
        expect(() => eventPayload({ ...base, all_day: true, start: "2026-02-30", end: "2026-03-01" })).toThrow("Choose a valid date.")
    })
    it("saves ordered, de-duplicated tags as private metadata", () => {
        expect(eventPayload({ ...base, start: "2026-12-14T12:00:00Z", end: "2026-12-14T13:00:00Z", tags: [" Exercise", "exercise", "outdoors", ""] }))
            .toMatchObject({ extendedProperties: { private: { galeTags: JSON.stringify(["Exercise", "outdoors"]) } } })
        expect(() => eventPayload({ ...base, start: "2026-12-14T12:00:00Z", end: "2026-12-14T13:00:00Z", tags: ["a,b"] })).toThrow("separated by commas")
    })
})

function googleCalendar(calls: { url: URL; init: RequestInit }[], events: CalendarEvent[]): FakeFetch {
    return (url, init) => {
        calls.push({ url, init })
        if (init.method === "DELETE") return new Response(null, { status: 204 })
        if (init.method === "POST") {
            const body = JSON.parse(String(init.body))
            return body.id === "dupli" ? new Response(null, { status: 409 }) : Response.json({ ...body, status: "confirmed" })
        }
        if (init.method === "PATCH") return Response.json({ ...events[0], ...JSON.parse(String(init.body)) })
        if (url.pathname.endsWith("/events/dupli")) return Response.json({ id: "dupli", summary: "Existing", start: { dateTime: "2026-12-14T18:00:00Z" }, end: { dateTime: "2026-12-14T19:00:00Z" } })
        if (url.searchParams.get("singleEvents") === "false") {
            return Response.json({ items: [{ id: "series", extendedProperties: { private: { galeSeriesTags: JSON.stringify(["work"]) } } }] })
        }
        return Response.json(url.searchParams.has("pageToken") ? { items: events.slice(1) } : { items: events.slice(0, 1), nextPageToken: "2" })
    }
}

const events: CalendarEvent[] = [
    { id: "one", summary: "Gym", start: { dateTime: "2026-12-14T17:00:00Z" }, end: { dateTime: "2026-12-14T18:00:00Z" }, extendedProperties: { private: { galeTags: "[\"exercise\"]" } } },
    { id: "two", summary: "Standup", recurringEventId: "series", start: { dateTime: "2026-12-15T17:00:00Z" }, end: { dateTime: "2026-12-15T17:15:00Z" } },
    { id: "gone", status: "cancelled", start: { date: "2026-12-16" }, end: { date: "2026-12-17" } },
]

describe("calendar", () => {
    it("loads every page within Gale's local day boundaries, with tags and series tags", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        const result = await withCtx(ctx => getEvents(ctx, "2026-12-14", 7), { fake: googleCalendar(calls, events), connected: ["calendar"] })
        // Midnight in Los Angeles is 08:00 UTC in December.
        expect(calls[0]!.url.searchParams.get("timeMin")).toBe("2026-12-14T08:00:00.000Z")
        expect(calls[0]!.url.searchParams.get("timeMax")).toBe("2026-12-21T08:00:00.000Z")
        expect(result.events.map(e => [e.id, e.tags, e.seriesTags])).toEqual([["one", ["exercise"], undefined], ["two", undefined, ["work"]]])
        expect(result.events[0]).not.toHaveProperty("extendedProperties")
    })

    it("keeps the saved snapshot in step with edits and serves it during outages", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        await withCtx(async ctx => {
            await getEvents(ctx, "2026-12-14", 7)
            await createEvent(ctx, { id: "dinner01", summary: "Dinner", all_day: false, start: "2026-12-16T02:00:00Z", end: "2026-12-16T03:00:00Z" })
            await deleteEvent(ctx, "one")
            expect(calls.at(-1)!.init.body).toBeUndefined()
            ctx.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch
            const offline = await getEvents(ctx, "2026-12-14", 7)
            expect(offline.error).toBeTruthy()
            expect(offline.events.map(e => e.id)).toEqual(["two", "dinner01"])
        }, { fake: googleCalendar(calls, events), connected: ["calendar"] })
    })

    it("retrying a creation with the same id returns the existing event", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        const event = await withCtx(ctx => createEvent(ctx, { id: "dupli", summary: "Again", all_day: false, start: "2026-12-14T18:00:00Z", end: "2026-12-14T19:00:00Z" }),
            { fake: googleCalendar(calls, events), connected: ["calendar"] })
        expect(event.summary).toBe("Existing")
    })

    it("tagging sends only private metadata", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        await withCtx(ctx => updateEvent(ctx, { id: "one", tags_only: true, tags: ["focus"] }), { fake: googleCalendar(calls, events), connected: ["calendar"] })
        expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ extendedProperties: { private: { galeTags: "[\"focus\"]" } } })
    })

    it("needs the calendar scope", async () => {
        await withCtx(async ctx => {
            expect(await getEvents(ctx, "2026-12-14", 7)).toEqual({ connected: false, events: [] })
            expect(cachedEvents(ctx, "2026-12-14", 7)).toEqual([])
        })
    })
})
