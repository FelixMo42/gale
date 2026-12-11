import { expect, test } from "bun:test"
import { calendar_event_request, calendar_event_tags, event_dates, event_payload, events_on_day, fetch_calendar_events, parse_calendar_date, write_calendar_event, type CalendarEvent } from "./google_calendar.ts"
import { CalendarContents, layout_day_events } from "../google_calendar.tsx"
import { add_days, format_date_file } from "./time.ts"

const timed = (id: string, start: string, end: string): CalendarEvent => ({ id, summary: id, start: { dateTime: start }, end: { dateTime: end } })

test("Calendar parses local dates strictly and stores all-day end dates exclusively", () => {
    expect(format_date_file(parse_calendar_date("2026-12-10"))).toBe("2026-12-10")
    expect(() => parse_calendar_date("2026-02-30")).toThrow("valid date")
    expect(() => parse_calendar_date("2026-12-10T00:00:00Z")).toThrow("valid date")
    const result = event_payload({ summary: " Birthday ", start: "2026-12-10", end: "2026-12-10", all_day: true })
    expect(result.summary).toBe("Birthday")
    expect(result.start).toEqual({ date: "2026-12-10" })
    expect(result.end).toEqual({ date: "2026-12-11" })
})

test("Calendar rejects reversed or ambiguous times", () => {
    expect(() => event_payload({ summary: "Event", start: "2026-12-10T10:00", end: "2026-12-10T11:00", all_day: false })).toThrow("valid start")
    expect(() => event_payload({ summary: "Event", start: "2026-12-10T10:00:00Z", end: "2026-12-10T09:00:00Z", all_day: false })).toThrow("end must be after")
    expect(() => event_payload({ summary: " ", start: "2026-12-10", end: "2026-12-10", all_day: true })).toThrow("event name")
})

test("Calendar loads all event pages and expands recurring events within local day boundaries", async () => {
    const start = new Date(2026, 2, 8), end = add_days(start, 1)
    let calls = 0
    const request = (async (input: string | URL | Request, options?: RequestInit) => {
        calls++
        const url = new URL(String(input))
        expect(url.searchParams.get("timeMin")).toBe(start.toISOString())
        expect(url.searchParams.get("timeMax")).toBe(end.toISOString())
        expect(url.searchParams.get("singleEvents")).toBe("true")
        expect(url.searchParams.get("orderBy")).toBe("startTime")
        expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer test")
        return Response.json(calls === 1 ? { items: [timed("first", start.toISOString(), end.toISOString())], nextPageToken: "next" }
            : { items: [timed("second", start.toISOString(), end.toISOString()), { status: "cancelled" }] })
    }) as typeof fetch
    expect((await fetch_calendar_events("test", start, 1, request)).map(event => event.id)).toEqual(["first", "second"])
    expect(calls).toBe(2)
})

test("Day layout clips events crossing midnight and puts overlaps in separate columns", () => {
    const day = new Date(2026, 11, 10)
    const stamp = (day: number, hour: number) => new Date(2026, 11, day, hour).toISOString()
    const events = [timed("overnight", stamp(9, 23), stamp(10, 2)), timed("one", stamp(10, 9), stamp(10, 11)), timed("two", stamp(10, 10), stamp(10, 12)),
        { id: "all-day", start: { date: "2026-12-10" }, end: { date: "2026-12-11" } }, timed("finished", stamp(9, 22), stamp(10, 0))]
    expect(events_on_day(events, day).map(event => event.id)).toEqual(["overnight", "one", "two", "all-day"])
    const blocks = layout_day_events(events, day)
    expect(blocks.map(block => [block.event.id, block.start, block.end, block.lane, block.lanes])).toEqual([
        ["overnight", 0, 120, 0, 1], ["one", 540, 660, 0, 2], ["two", 600, 720, 1, 2],
    ])
    expect(event_dates(events[3]!)[0].getDate()).toBe(10)
})

test("Calendar renders remote event text safely", () => {
    const event = { ...timed("event", new Date(2026, 11, 10, 9).toISOString(), new Date(2026, 11, 10, 10).toISOString()), summary: "<script>alert(1)</script>" }
    const html = String(CalendarContents({ date: new Date(2026, 11, 10), days: 1, events: [event] }))
    expect(html).toContain("<span>&lt;script&gt;")
    expect(html).not.toContain("<span><script>")
    expect(html).not.toContain("contenteditable")
})

test("Calendar saves ordered tags privately and uses the first tag with an image", async () => {
    const date = new Date(2026, 11, 10)
    const start = new Date(2026, 11, 10, 9).toISOString(), end = new Date(2026, 11, 10, 10).toISOString()
    const input = { id: "event", summary: "Lunch", start, end, all_day: false,
        tags: [" Outdoors ", "Exercise", "exercise", "work"] }
    const original = { ...timed(input.id, start, end), summary: input.summary }
    const request = (async (_url: unknown, options?: RequestInit) => {
        const payload = JSON.parse(String(options?.body))
        expect(payload.extendedProperties).toEqual({ private: { galeTags: '["Outdoors","Exercise","work"]' } })
        return Response.json({ ...original, extendedProperties: { private: { ...payload.extendedProperties.private, otherApp: "internal value" } } })
    }) as typeof fetch

    const saved = (await write_calendar_event("token", "PATCH", input, request))!
    expect(calendar_event_tags(saved.extendedProperties)).toEqual(["Outdoors", "Exercise", "work"])
    const render = (event: CalendarEvent) => String(CalendarContents({ date, days: 7, events: [event] }))
    const html = render(saved)
    expect(html).toContain("heart.jpg")
    expect(html).not.toContain("food.png")
    expect(html).not.toContain("internal value")
    expect(render(original)).toContain("food.png")
    const cleared = event_payload({ ...input, tags: [] }).extendedProperties
    expect(calendar_event_tags(cleared)).toEqual([])
    expect(render({ ...original, extendedProperties: cleared })).not.toContain("--gcal-event-background:")
    expect(() => event_payload({ ...input, tags: ["a".repeat(1024)] })).toThrow("tags are too long")
})

test("Calendar updates a single recurring occurrence and preserves fields omitted from the patch", async () => {
    const input = { id: "series_instance", etag: '"v1"', summary: "Changed", start: "2026-12-10T09:00:00Z", end: "2026-12-10T10:00:00Z", all_day: false }
    const request = (async (url: string | URL | Request, options?: RequestInit) => {
        expect(String(url)).toEndWith("/events/series_instance")
        expect(options?.method).toBe("PATCH")
        expect(new Headers(options?.headers).get("If-Match")).toBe('"v1"')
        const payload = JSON.parse(String(options?.body))
        expect(payload.summary).toBe("Changed")
        expect(payload.recurrence).toBeUndefined()
        expect(payload.attendees).toBeUndefined()
        expect(payload.extendedProperties).toBeUndefined()
        return Response.json({ id: input.id, ...payload })
    }) as typeof fetch
    expect((await write_calendar_event("token", "PATCH", input, request))?.id).toBe(input.id)
    const conflict = (async () => new Response(null, { status: 412 })) as unknown as typeof fetch
    await expect(write_calendar_event("token", "PATCH", input, conflict)).rejects.toThrow("changed in Google Calendar")
})

test("Calendar sends only private metadata when tagging a Gmail event", async () => {
    const event = { ...timed("gmail_event", "2026-12-10T18:00:00Z", "2026-12-10T20:00:00Z"), eventType: "fromGmail", etag: '"v1"' }
    const request = (async (_url: unknown, options?: RequestInit) => {
        expect(options?.method).toBe("PATCH")
        expect(new Headers(options?.headers).get("If-Match")).toBe(event.etag)
        const body = JSON.parse(String(options?.body))
        expect(body).toEqual({ extendedProperties: { private: { galeTags: '["rats"]' } } })
        return Response.json({ ...event, ...body })
    }) as typeof fetch

    const saved = await write_calendar_event("token", "PATCH", { id: event.id, etag: event.etag, tags_only: true, tags: ["rats"] }, request)
    expect(calendar_event_tags(saved?.extendedProperties)).toEqual(["rats"])
    expect(saved?.start).toEqual(event.start)

    const restricted = (async () => Response.json({ error: { errors: [{ reason: "eventTypeRestriction" }] } }, { status: 400 })) as unknown as typeof fetch
    await expect(write_calendar_event("token", "PATCH", { id: event.id, tags_only: true, tags: ["rats"] }, restricted)).rejects.toThrow("Google Calendar blocks private tag changes")
})

test("Calendar insertion uses a stable ID and deletion sends no event body", async () => {
    const input = { id: "abcdef123", summary: "New", start: "2026-12-10", end: "2026-12-10", all_day: true }
    const create = (async (_url: unknown, options?: RequestInit) => {
        expect(options?.method).toBe("POST")
        expect(JSON.parse(String(options?.body)).id).toBe(input.id)
        return Response.json({ ...event_payload(input), id: input.id })
    }) as typeof fetch
    expect((await write_calendar_event("token", "POST", input, create))?.id).toBe(input.id)
    const remove = (async (_url: unknown, options?: RequestInit) => {
        expect(options?.method).toBe("DELETE")
        expect(options?.body).toBeUndefined()
        return new Response(null, { status: 204 })
    }) as unknown as typeof fetch
    expect(await write_calendar_event("token", "DELETE", input, remove)).toBeUndefined()
})

test("Calendar mutation endpoint rejects cross-origin requests", async () => {
    const response = await calendar_event_request(new Request("http://localhost:8042/api/google/calendar/events", {
        method: "DELETE", headers: { Origin: "https://other.example" }, body: JSON.stringify({ id: "example" }),
    }))
    expect(response.status).toBe(403)
})
