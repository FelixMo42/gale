import { get, set } from "./api.ts"
import { access_token, google_has_scope, google_connection_version } from "./google_tasks.ts"
import { add_days, format_date_file, parse_date_file } from "./time.ts"

const calendar_scope = "https://www.googleapis.com/auth/calendar.events"
const cache_key = "google.calendar.cache"
let revision = 0
const calendar_id = () => process.env.GOOGLE_CALENDAR_ID || "primary"
const base_url = () => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar_id())}/events`

export type CalendarEvent = {
    id: string; summary?: string; description?: string; location?: string; htmlLink?: string;
    start: { date?: string; dateTime?: string; timeZone?: string };
    end: { date?: string; dateTime?: string; timeZone?: string };
    status?: string; recurringEventId?: string; etag?: string;
}
type Snapshot = { start: string; days: number; events: CalendarEvent[] }
type CalendarCache = Record<string, Snapshot>
const snapshot_key = (start: Date, days: number) => `${calendar_id()}:${format_date_file(start)}:${days}`

export function calendar_connected() { return google_has_scope(calendar_scope) }
export function parse_calendar_date(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new CalendarError("Choose a valid date.", 400)
    const date = parse_date_file(value)
    if (format_date_file(date) !== value) throw new CalendarError("Choose a valid date.", 400)
    return date
}
export function event_dates(event: CalendarEvent): [Date, Date] {
    return [event.start.dateTime ? new Date(event.start.dateTime) : parse_date_file(event.start.date!),
        event.end.dateTime ? new Date(event.end.dateTime) : parse_date_file(event.end.date!)]
}
export function events_on_day(events: CalendarEvent[], day: Date) {
    const start = parse_date_file(format_date_file(day)), end = add_days(start, 1)
    return events.filter(event => {
        const [from, to] = event_dates(event)
        return from < end && to > start
    })
}
export function cached_calendar_events(start: Date, days: number) {
    return get<CalendarCache>(cache_key)?.[snapshot_key(start, days)]?.events ?? []
}

export class CalendarError extends Error {
    constructor(message: string, public status: number) { super(message) }
}
async function check_response(response: Response) {
    if (response.status === 401 || response.status === 403) throw new CalendarError("Google Calendar access failed. Enable the Google Calendar API and reconnect your calendar.", 403)
    if (response.status === 412) throw new CalendarError("This event changed in Google Calendar. Refresh the calendar and open it again.", 409)
    if (response.status === 404 || response.status === 410) throw new CalendarError("This event or calendar is no longer available. Refresh the calendar.", 404)
    if (!response.ok) throw new CalendarError("Couldn’t update Google Calendar. Try again.", 502)
}

export async function fetch_calendar_events(token: string, start: Date, days: number, request: typeof fetch = fetch) {
    const from = parse_date_file(format_date_file(start)), to = add_days(from, days)
    const events: CalendarEvent[] = []
    let page: string | undefined
    do {
        const url = new URL(base_url())
        url.search = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(),
            singleEvents: "true", orderBy: "startTime", showDeleted: "false", maxResults: "2500",
            ...(page ? { pageToken: page } : {}),
        }).toString()
        const response = await request(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) })
        await check_response(response)
        const result = await response.json() as { items?: CalendarEvent[]; nextPageToken?: string }
        events.push(...(result.items ?? []).filter(event => event.status !== "cancelled"))
        page = result.nextPageToken
    } while (page)
    return events
}

export async function get_calendar_events(start: Date, days: number) {
    if (!calendar_connected()) throw new CalendarError("Connect Google Calendar to see your events.", 403)
    const version = revision
    const connection = google_connection_version()
    const events = await fetch_calendar_events(await access_token(), start, days)
    if (version !== revision || connection !== google_connection_version()) return cached_calendar_events(start, days)
    const cache = get<CalendarCache>(cache_key) ?? {}
    cache[snapshot_key(start, days)] = { start: format_date_file(start), days, events }
    set(cache_key, Object.fromEntries(Object.entries(cache).slice(-32)))
    return events
}

function update_cache(id: string, updated?: CalendarEvent) {
    revision++
    const cache = get<CalendarCache>(cache_key) ?? {}
    for (const [key, snapshot] of Object.entries(cache)) {
        if (!key.startsWith(`${calendar_id()}:`)) continue
        snapshot.events = snapshot.events.filter(event => event.id !== id)
        if (updated) {
            const [from, to] = event_dates(updated)
            const start = parse_date_file(snapshot.start), end = add_days(start, snapshot.days)
            if (from < end && to > start) snapshot.events.push(updated)
        }
        snapshot.events.sort((a, b) => event_dates(a)[0].getTime() - event_dates(b)[0].getTime())
    }
    set(cache_key, cache)
}

export type EventInput = { summary: string; start: string; end: string; all_day: boolean; description?: string; location?: string; id?: string; etag?: string }
export function event_payload(input: EventInput) {
    if (!input || typeof input.summary !== "string" || !input.summary.trim() || input.summary.length > 1024 || typeof input.start !== "string" || typeof input.end !== "string" || typeof input.all_day !== "boolean") {
        throw new CalendarError("Enter an event name, start, and end.", 400)
    }
    if ((input.description !== undefined && (typeof input.description !== "string" || input.description.length > 8000)) || (input.location !== undefined && (typeof input.location !== "string" || input.location.length > 1000))) {
        throw new CalendarError("The event description or location is too long.", 400)
    }
    let start: CalendarEvent["start"], end: CalendarEvent["end"]
    if (input.all_day) {
        const from = parse_calendar_date(input.start), last = parse_calendar_date(input.end)
        if (last < from) throw new CalendarError("The end must be after the start.", 400)
        start = { date: input.start }
        end = { date: format_date_file(add_days(last, 1)) }
    } else {
        const from = new Date(input.start), to = new Date(input.end)
        if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from || !/(Z|[+-]\d{2}:\d{2})$/.test(input.start) || !/(Z|[+-]\d{2}:\d{2})$/.test(input.end)) throw new CalendarError("Choose valid start and end times. The end must be after the start.", 400)
        start = { dateTime: from.toISOString() }
        end = { dateTime: to.toISOString() }
    }
    return { summary: input.summary.trim(), description: input.description ?? "", location: input.location ?? "", start, end }
}

export async function write_calendar_event(token: string, method: "POST" | "PATCH" | "DELETE", input: EventInput, request: typeof fetch = fetch) {
    if (method !== "POST" && (typeof input?.id !== "string" || !input.id)) throw new CalendarError("Choose an event.", 400)
    const payload = method === "DELETE" ? undefined : event_payload(input)
    if (method === "POST" && (typeof input.id !== "string" || !/^[0-9a-v]{5,1024}$/.test(input.id))) throw new CalendarError("Invalid new event identifier.", 400)
    const url = `${base_url()}${method === "POST" ? "" : `/${encodeURIComponent(input.id!)}`}`
    const response = await request(url, { method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(input.etag ? { "If-Match": input.etag } : {}) },
        body: payload ? JSON.stringify({ ...payload, ...(method === "POST" ? { id: input.id } : {}) }) : undefined,
        signal: AbortSignal.timeout(15000),
    })
    // Retrying creation with the same generated ID must not duplicate the event.
    if (method === "POST" && response.status === 409) {
        const existing = await request(`${base_url()}/${encodeURIComponent(input.id!)}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) })
        await check_response(existing)
        return await existing.json() as CalendarEvent
    }
    await check_response(response)
    return method === "DELETE" ? undefined : await response.json() as CalendarEvent
}

export async function calendar_event_request(req: Request) {
    const headers = { "Cache-Control": "no-store" }
    if (!["POST", "PATCH", "DELETE"].includes(req.method)) return new Response(null, { status: 405, headers: { ...headers, Allow: "POST, PATCH, DELETE" } })
    if (req.headers.get("origin") !== new URL(req.url).origin) return new Response(null, { status: 403, headers })
    try {
        if (!calendar_connected()) throw new CalendarError("Reconnect Google Calendar to allow editing.", 403)
        const input = await req.json() as EventInput
        const connection = google_connection_version()
        const event = await write_calendar_event(await access_token(), req.method as "POST" | "PATCH" | "DELETE", input)
        if (connection === google_connection_version()) update_cache(event?.id ?? input.id!, event)
        return Response.json({ event }, { headers })
    } catch (error) {
        return Response.json({ error: error instanceof CalendarError ? error.message : "Couldn’t save the event. Try again." }, {
            status: error instanceof CalendarError ? error.status : error instanceof SyntaxError ? 400 : 502, headers,
        })
    }
}
