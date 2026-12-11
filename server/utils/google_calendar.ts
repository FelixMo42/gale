import { get, set } from "./api.ts"
import { access_token, google_has_scope, google_connection_version } from "./google_tasks.ts"
import { add_days, format_date_file, parse_date_file } from "./time.ts"

const calendar_scope = "https://www.googleapis.com/auth/calendar.events"
const cache_key = "google.calendar.cache"
const tags_key = "galeTags"
const series_tags_key = "galeSeriesTags"
const tagged_series_key = "galeTaggedSeries"
let revision = 0
const calendar_id = () => process.env.GOOGLE_CALENDAR_ID || "primary"
const base_url = () => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendar_id())}/events`

export type CalendarEvent = {
    id: string; summary?: string; description?: string; location?: string; htmlLink?: string;
    start: { date?: string; dateTime?: string; timeZone?: string };
    end: { date?: string; dateTime?: string; timeZone?: string };
    status?: string; recurringEventId?: string; etag?: string; eventType?: string;
    extendedProperties?: { private?: Record<string, string>; shared?: Record<string, string> };
    seriesTags?: string[];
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

async function list_calendar_events(token: string, params: Record<string, string>, request: typeof fetch) {
    const events: CalendarEvent[] = []
    let page: string | undefined
    do {
        const url = new URL(base_url())
        url.search = new URLSearchParams({ ...params, showDeleted: "false", maxResults: "2500", ...(page ? { pageToken: page } : {}) }).toString()
        const response = await request(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000) })
        await check_response(response)
        const result = await response.json() as { items?: CalendarEvent[]; nextPageToken?: string }
        events.push(...(result.items ?? []).filter(event => event.status !== "cancelled"))
        page = result.nextPageToken
    } while (page)
    return events
}

export async function fetch_calendar_events(token: string, start: Date, days: number, request: typeof fetch = fetch) {
    const from = parse_date_file(format_date_file(start)), to = add_days(from, days)
    const events = await list_calendar_events(token, {
        timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: "true", orderBy: "startTime",
    }, request)
    if (!events.some(event => event.recurringEventId)) return events

    // Exceptions can have their own metadata, so read series tags from the parent events.
    const parents = await list_calendar_events(token, {
        singleEvents: "false", privateExtendedProperty: `${tagged_series_key}=1`,
        fields: "items(id,recurringEventId,extendedProperties(private)),nextPageToken",
    }, request)
    const tags_by_parent = new Map(parents.filter(event => !event.recurringEventId)
        .map(event => [event.id, calendar_series_tags(event)]))
    return events.map(event => event.recurringEventId
        ? { ...event, seriesTags: tags_by_parent.get(event.recurringEventId) } : event)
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

function update_cache(id: string, updated?: CalendarEvent, whole_series = false) {
    revision++
    const cache = get<CalendarCache>(cache_key) ?? {}
    for (const [key, snapshot] of Object.entries(cache)) {
        if (!key.startsWith(`${calendar_id()}:`)) continue
        if (whole_series && updated) {
            const seriesTags = calendar_series_tags(updated)
            snapshot.events = snapshot.events.map(event => event.recurringEventId === id ? { ...event, seriesTags } : event)
            continue
        }
        const previous = snapshot.events.find(event => event.id === id)
        snapshot.events = snapshot.events.filter(event => event.id !== id)
        if (updated) {
            const [from, to] = event_dates(updated)
            const start = parse_date_file(snapshot.start), end = add_days(start, snapshot.days)
            if (from < end && to > start) {
                const seriesTags = previous?.seriesTags ?? calendar_series_tags(updated)
                snapshot.events.push(updated.recurringEventId ? { ...updated, seriesTags } : updated)
            }
        }
        snapshot.events.sort((a, b) => event_dates(a)[0].getTime() - event_dates(b)[0].getTime())
    }
    set(cache_key, cache)
}

function normalize_tags(value: unknown): string[] {
    if (!Array.isArray(value)) throw new CalendarError("Enter tags separated by commas.", 400)
    const tags = new Map<string, string>()
    for (const tag of value) {
        if (typeof tag !== "string" || /[,\p{Cc}]/u.test(tag)) throw new CalendarError("Enter tags separated by commas.", 400)
        const label = tag.trim()
        const key = label.toLowerCase()
        if (label && !tags.has(key)) tags.set(key, label)
    }
    return [...tags.values()]
}

function stored_tags(value: string | undefined) {
    if (typeof value !== "string") return undefined
    try { return normalize_tags(JSON.parse(value)) }
    catch { return undefined }
}

export function calendar_event_tags(properties: CalendarEvent["extendedProperties"]) {
    return stored_tags(properties?.private?.[tags_key])
}

function calendar_series_tags(event: CalendarEvent) {
    return stored_tags(event.extendedProperties?.private?.[series_tags_key])
}

export type EventInput = { summary: string; start: string; end: string; all_day: boolean; description?: string; location?: string; tags?: string[]; id?: string; etag?: string }
type TagsInput = { tags_only: true; whole_series?: true; tags: string[]; id: string; etag?: string }

function tags_payload(input: unknown, whole_series = false) {
    const tags = JSON.stringify(normalize_tags(input))
    if (tags.length > 1024) throw new CalendarError("The event tags are too long. Shorten or remove a tag.", 400)
    const properties: Record<string, string> = whole_series
        ? { [series_tags_key]: tags, [tagged_series_key]: "1" } : { [tags_key]: tags }
    return { extendedProperties: { private: properties } }
}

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
    const payload = { summary: input.summary.trim(), description: input.description ?? "", location: input.location ?? "", start, end }
    return input.tags === undefined ? payload : { ...payload, ...tags_payload(input.tags) }
}

async function fetch_calendar_event(token: string, id: string, request: typeof fetch) {
    const response = await request(`${base_url()}/${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
    })
    await check_response(response)
    return await response.json() as CalendarEvent
}

export async function write_calendar_event(token: string, method: "POST" | "PATCH" | "DELETE", input: EventInput | TagsInput, request: typeof fetch = fetch) {
    if (method !== "POST" && (typeof input?.id !== "string" || !input.id)) throw new CalendarError("Choose an event.", 400)
    if (method === "POST" && (typeof input?.id !== "string" || !/^[0-9a-v]{5,1024}$/.test(input.id))) throw new CalendarError("Invalid new event identifier.", 400)
    const whole_series = method === "PATCH" && "tags_only" in input && input.whole_series === true
    let target_id = input.id
    let etag = input.etag
    let payload: ReturnType<typeof event_payload> | ReturnType<typeof tags_payload> | undefined
    if (method !== "DELETE") {
        if ("tags_only" in input) {
            if (method !== "PATCH" || input.tags_only !== true) throw new CalendarError("Choose an existing event to tag.", 400)
            payload = tags_payload(input.tags, whole_series)
            if (whole_series) {
                const occurrence = await fetch_calendar_event(token, input.id, request)
                if (!occurrence.recurringEventId) throw new CalendarError("Choose a recurring event to tag its whole series.", 400)
                const parent = await fetch_calendar_event(token, occurrence.recurringEventId, request)
                target_id = occurrence.recurringEventId
                etag = parent.etag
            }
        } else {
            payload = event_payload(input)
        }
    }
    const url = `${base_url()}${method === "POST" ? "" : `/${encodeURIComponent(target_id!)}`}${whole_series ? "?sendUpdates=none" : ""}`
    const response = await request(url, { method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(etag ? { "If-Match": etag } : {}) },
        body: payload ? JSON.stringify({ ...payload, ...(method === "POST" ? { id: input.id } : {}) }) : undefined,
        signal: AbortSignal.timeout(15000),
    })
    // Retrying creation with the same generated ID must not duplicate the event.
    if (method === "POST" && response.status === 409) {
        return fetch_calendar_event(token, input.id!, request)
    }
    if (method === "PATCH" && "tags_only" in input && response.status === 400) {
        const failure = await response.json().catch(() => undefined) as { error?: { errors?: { reason?: string }[] } } | undefined
        if (failure?.error?.errors?.some(error => error.reason === "eventTypeRestriction")) {
            throw new CalendarError("Google Calendar blocks private tag changes on this event because of its event settings.", 422)
        }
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
        const input = await req.json() as EventInput | TagsInput
        const connection = google_connection_version()
        const event = await write_calendar_event(await access_token(), req.method as "POST" | "PATCH" | "DELETE", input)
        const whole_series = req.method === "PATCH" && "tags_only" in input && input.whole_series === true
        if (connection === google_connection_version()) update_cache(event?.id ?? input.id!, event, whole_series)
        return Response.json({ event }, { headers })
    } catch (error) {
        return Response.json({ error: error instanceof CalendarError ? error.message : "Couldn’t save the event. Try again." }, {
            status: error instanceof CalendarError ? error.status : error instanceof SyntaxError ? 400 : 502, headers,
        })
    }
}
