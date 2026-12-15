import { addDays, isDay, startOfDayInZone, type Day } from "../../../shared/time"
import { AppError, bump, version, type Ctx } from "../../lib/context"
import { googleFetch, hasScope } from "../../lib/google"
import type { CalendarEvent, CalendarResponse, EventInput, TagsInput } from "./schema"

const CACHE = "google.calendar.cache"
const TAGS = "galeTags"
const SERIES_TAGS = "galeSeriesTags"
const TAGGED_SERIES = "galeTaggedSeries"

type Snapshot = { start: Day; days: number; events: CalendarEvent[] }
type Cache = Record<string, Snapshot>

const calendarId = (ctx: Ctx) => ctx.env.GOOGLE_CALENDAR_ID || "primary"
const baseUrl = (ctx: Ctx) => `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId(ctx))}/events`
const snapshotKey = (ctx: Ctx, start: Day, days: number) => `${calendarId(ctx)}:${start}:${days}`

export function parseDay(value: string): Day {
    if (!isDay(value)) throw new AppError("Choose a valid date.", 400)
    return value
}

/** [start, end) of an event as instants; all-day events use local midnights. */
export function eventRange(ctx: Ctx, event: CalendarEvent): [Date, Date] {
    return [
        event.start.dateTime ? new Date(event.start.dateTime) : startOfDayInZone(event.start.date!, ctx.timeZone),
        event.end.dateTime ? new Date(event.end.dateTime) : startOfDayInZone(event.end.date!, ctx.timeZone),
    ]
}

export function cachedEvents(ctx: Ctx, start: Day, days: number) {
    return ctx.kv.get<Cache>(CACHE)?.[snapshotKey(ctx, start, days)]?.events ?? []
}

async function check(response: Response) {
    if (response.status === 401 || response.status === 403) throw new AppError("Google Calendar access failed. Enable the Google Calendar API and reconnect your calendar.", 403)
    if (response.status === 412) throw new AppError("This event changed in Google Calendar. Refresh the calendar and open it again.", 409)
    if (response.status === 404 || response.status === 410) throw new AppError("This event or calendar is no longer available. Refresh the calendar.", 404)
    if (!response.ok) throw new AppError("Couldn’t update Google Calendar. Try again.", 502)
}

async function listEvents(ctx: Ctx, params: Record<string, string>) {
    const events: CalendarEvent[] = []
    let page: string | undefined
    do {
        const url = new URL(baseUrl(ctx))
        url.search = new URLSearchParams({ ...params, showDeleted: "false", maxResults: "2500", ...(page ? { pageToken: page } : {}) }).toString()
        const response = await googleFetch(ctx, url)
        await check(response)
        const result = await response.json() as { items?: CalendarEvent[]; nextPageToken?: string }
        events.push(...(result.items ?? []).filter(event => event.status !== "cancelled"))
        page = result.nextPageToken
    } while (page)
    return events
}

function normalizeTags(value: unknown): string[] {
    if (!Array.isArray(value)) throw new AppError("Enter tags separated by commas.", 400)
    const tags = new Map<string, string>()
    for (const tag of value) {
        if (typeof tag !== "string" || /[,\p{Cc}]/u.test(tag)) throw new AppError("Enter tags separated by commas.", 400)
        const label = tag.trim()
        if (label && !tags.has(label.toLowerCase())) tags.set(label.toLowerCase(), label)
    }
    return [...tags.values()]
}

function storedTags(value: string | undefined) {
    if (typeof value !== "string") return undefined
    try { return normalizeTags(JSON.parse(value)) } catch { return undefined }
}

const occurrenceTags = (event: CalendarEvent) => storedTags(event.extendedProperties?.private?.[TAGS])
const seriesTags = (event: CalendarEvent) => storedTags(event.extendedProperties?.private?.[SERIES_TAGS])

/** Adds `tags` from Gale's private metadata so clients never parse extendedProperties. */
function withTags(event: CalendarEvent): CalendarEvent {
    const { extendedProperties: _, ...rest } = event
    const tags = occurrenceTags(event)
    return tags ? { ...rest, tags } : rest
}

/** Events overlapping [start, start + days) in Gale's time zone, with series tags filled in. */
export async function fetchEvents(ctx: Ctx, start: Day, days: number): Promise<CalendarEvent[]> {
    const eventList = listEvents(ctx, {
        timeMin: startOfDayInZone(start, ctx.timeZone).toISOString(),
        timeMax: startOfDayInZone(addDays(start, days), ctx.timeZone).toISOString(),
        singleEvents: "true", orderBy: "startTime",
    })
    // Exceptions can have their own metadata, so series tags come from the parent events.
    // Both lists load at once: waiting for the first to decide on the second doubles the wait.
    const parentList = listEvents(ctx, {
        singleEvents: "false", privateExtendedProperty: `${TAGGED_SERIES}=1`,
        fields: "items(id,recurringEventId,extendedProperties(private)),nextPageToken",
    })
    parentList.catch(() => {}) // Awaited below only when a recurring event needs it.
    const events = await eventList
    if (!events.some(event => event.recurringEventId)) return events.map(withTags)
    const parents = await parentList
    const byParent = new Map(parents.filter(event => !event.recurringEventId).map(event => [event.id, seriesTags(event)]))
    return events.map(event => event.recurringEventId
        ? { ...withTags(event), seriesTags: byParent.get(event.recurringEventId) } : withTags(event))
}

export async function getEvents(ctx: Ctx, start: Day, days: number): Promise<CalendarResponse> {
    parseDay(start)
    if (!hasScope(ctx, "calendar")) return { connected: false, events: [] }
    const before = version(ctx, "calendar")
    try {
        const events = await fetchEvents(ctx, start, days)
        if (before !== version(ctx, "calendar")) return { connected: true, events: cachedEvents(ctx, start, days) }
        const cache = ctx.kv.get<Cache>(CACHE) ?? {}
        delete cache[snapshotKey(ctx, start, days)]
        cache[snapshotKey(ctx, start, days)] = { start, days, events }
        ctx.kv.set(CACHE, Object.fromEntries(Object.entries(cache).slice(-32)))
        return { connected: true, events }
    } catch (error) {
        return { connected: true, events: cachedEvents(ctx, start, days), error: error instanceof Error ? error.message : "Couldn’t load Google Calendar." }
    }
}

/** Keeps saved snapshots in step with an edit so the next page open is already right. */
function updateCache(ctx: Ctx, id: string, updated?: CalendarEvent, wholeSeries = false) {
    bump(ctx, "calendar")
    const cache = ctx.kv.get<Cache>(CACHE) ?? {}
    for (const [key, snapshot] of Object.entries(cache)) {
        if (!key.startsWith(`${calendarId(ctx)}:`)) continue
        if (wholeSeries && updated) {
            const tags = seriesTags(updated)
            snapshot.events = snapshot.events.map(event => event.recurringEventId === id ? { ...event, seriesTags: tags } : event)
            continue
        }
        const previous = snapshot.events.find(event => event.id === id)
        snapshot.events = snapshot.events.filter(event => event.id !== id)
        if (updated) {
            const [from, to] = eventRange(ctx, updated)
            const start = startOfDayInZone(snapshot.start, ctx.timeZone)
            const end = startOfDayInZone(addDays(snapshot.start, snapshot.days), ctx.timeZone)
            if (from < end && to > start) {
                const event = withTags(updated)
                snapshot.events.push(updated.recurringEventId ? { ...event, seriesTags: previous?.seriesTags } : event)
            }
        }
        snapshot.events.sort((a, b) => eventRange(ctx, a)[0].getTime() - eventRange(ctx, b)[0].getTime())
    }
    ctx.kv.set(CACHE, cache)
}

function tagsPayload(input: unknown, wholeSeries = false) {
    const tags = JSON.stringify(normalizeTags(input))
    if (tags.length > 1024) throw new AppError("The event tags are too long. Shorten or remove a tag.", 400)
    return { extendedProperties: { private: wholeSeries ? { [SERIES_TAGS]: tags, [TAGGED_SERIES]: "1" } : { [TAGS]: tags } } }
}

/** Google's request body for an event. All-day end dates arrive inclusive and leave exclusive. */
export function eventPayload(input: EventInput) {
    if (!input.summary.trim() || input.summary.length > 1024) throw new AppError("Enter an event name, start, and end.", 400)
    if ((input.description?.length ?? 0) > 8000 || (input.location?.length ?? 0) > 1000) {
        throw new AppError("The event description or location is too long.", 400)
    }
    let start: CalendarEvent["start"], end: CalendarEvent["end"]
    if (input.all_day) {
        const from = parseDay(input.start), last = parseDay(input.end)
        if (last < from) throw new AppError("The end must be after the start.", 400)
        start = { date: from }
        end = { date: addDays(last, 1) }
    } else {
        const from = new Date(input.start), to = new Date(input.end)
        const zoned = /(Z|[+-]\d{2}:\d{2})$/
        if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to <= from || !zoned.test(input.start) || !zoned.test(input.end)) {
            throw new AppError("Choose valid start and end times. The end must be after the start.", 400)
        }
        start = { dateTime: from.toISOString() }
        end = { dateTime: to.toISOString() }
    }
    const payload = { summary: input.summary.trim(), description: input.description ?? "", location: input.location ?? "", start, end }
    return input.tags === undefined ? payload : { ...payload, ...tagsPayload(input.tags) }
}

async function fetchEvent(ctx: Ctx, id: string) {
    const response = await googleFetch(ctx, `${baseUrl(ctx)}/${encodeURIComponent(id)}`)
    await check(response)
    return await response.json() as CalendarEvent
}

function requireCalendar(ctx: Ctx) {
    if (!hasScope(ctx, "calendar")) throw new AppError("Reconnect Google Calendar to allow editing.", 403)
}

/** Creates an event. Retrying with the same id never creates a duplicate. */
export async function createEvent(ctx: Ctx, input: EventInput) {
    requireCalendar(ctx)
    if (!/^[0-9a-v]{5,1024}$/.test(input.id)) throw new AppError("Invalid new event identifier.", 400)
    const response = await googleFetch(ctx, baseUrl(ctx), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...eventPayload(input), id: input.id }),
    })
    const event = response.status === 409 ? await fetchEvent(ctx, input.id) : (await check(response), await response.json() as CalendarEvent)
    updateCache(ctx, event.id, event)
    return withTags(event)
}

/** Edits an event, or only its tags (optionally on the whole recurring series). */
export async function updateEvent(ctx: Ctx, input: EventInput | TagsInput) {
    requireCalendar(ctx)
    const connection = version(ctx, "google.connection")
    let targetId = input.id
    let etag = input.etag
    let payload: object
    const wholeSeries = "tags_only" in input && input.whole_series === true
    if ("tags_only" in input) {
        payload = tagsPayload(input.tags, wholeSeries)
        if (wholeSeries) {
            const occurrence = await fetchEvent(ctx, input.id)
            if (!occurrence.recurringEventId) throw new AppError("Choose a recurring event to tag its whole series.", 400)
            const parent = await fetchEvent(ctx, occurrence.recurringEventId)
            targetId = occurrence.recurringEventId
            etag = parent.etag
        }
    } else {
        payload = eventPayload(input)
    }
    const response = await googleFetch(ctx, `${baseUrl(ctx)}/${encodeURIComponent(targetId)}${wholeSeries ? "?sendUpdates=none" : ""}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(etag ? { "If-Match": etag } : {}) },
        body: JSON.stringify(payload),
    })
    if ("tags_only" in input && response.status === 400) {
        const failure = await response.clone().json().catch(() => undefined) as { error?: { errors?: { reason?: string }[] } } | undefined
        if (failure?.error?.errors?.some(error => error.reason === "eventTypeRestriction")) {
            throw new AppError("Google Calendar blocks private tag changes on this event because of its event settings.", 422)
        }
    }
    await check(response)
    const event = await response.json() as CalendarEvent
    if (connection === version(ctx, "google.connection")) updateCache(ctx, wholeSeries ? targetId : event.id, event, wholeSeries)
    return withTags(event)
}

export async function deleteEvent(ctx: Ctx, id: string, etag?: string) {
    requireCalendar(ctx)
    const response = await googleFetch(ctx, `${baseUrl(ctx)}/${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: etag ? { "If-Match": etag } : {},
    })
    await check(response)
    updateCache(ctx, id)
}

