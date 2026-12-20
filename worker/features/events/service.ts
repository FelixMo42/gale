import { z } from "zod"
import { addDays, isDay, startOfDayInZone, type Day } from "../../../shared/time"
import { AppError, today, type Ctx } from "../../lib/context"
import { expand, parseIcs, type IcsEvent } from "./ics"
import { AddFeedInput, DismissInput, FEED_COLORS, UpdateFeedInput, type EventsResponse, type Feed, type FeedEvent, type FeedStatus } from "./schema"

const FEEDS = "events.feeds"
/** Dismissed events, by `sameEvent` key, with when they start (to forget them once long past). */
const DISMISSED = "events.dismissed"
type Dismissed = Record<string, { title: string; start: string; dismissedAt: number }>
/** Dismissals are forgotten this long after the event started. */
const KEEP_DISMISSED_MS = 30 * 24 * 60 * 60 * 1000
const cacheKey = (id: string) => `events.feed.${id}`

/** A feed's last good copy, and the error from the latest try if it failed. */
type Cache = { fetchedAt: number | null; triedAt: number; events: IcsEvent[]; error?: string }

/** Feeds are fetched again when their copy is older than this. */
export const STALE_MS = 30 * 60 * 1000
const MAX_FEEDS = 50
const MAX_BYTES = 5_000_000
const TIMEOUT_MS = 10_000

/** Validates input from agents too, so a bad address reads as a tool error, not a crash. */
function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
    const result = schema.safeParse(input)
    if (!result.success) throw new AppError(result.error.issues[0]?.message ?? "Invalid input.", 400)
    return result.data
}

export function listFeeds(ctx: Ctx): Feed[] {
    return ctx.kv.get<Feed[]>(FEEDS) ?? []
}

function findFeed(ctx: Ctx, id: string) {
    const feed = listFeeds(ctx).find(f => f.id === id)
    if (!feed) throw new AppError("There’s no such event feed. List the feeds to see their ids.", 404)
    return feed
}

function status(ctx: Ctx, feed: Feed): FeedStatus {
    const cache = ctx.kv.get<Cache>(cacheKey(feed.id))
    return { ...feed, fetchedAt: cache?.fetchedAt ?? null, ...(cache?.error ? { error: cache.error } : {}), count: cache?.events.length ?? 0 }
}

export function feedStatuses(ctx: Ctx): FeedStatus[] {
    return listFeeds(ctx).map(feed => status(ctx, feed))
}

/** Downloads and parses a feed. Errors are worded for Felix. */
async function download(ctx: Ctx, url: string): Promise<{ events: IcsEvent[]; name?: string }> {
    let response: Response
    try {
        response = await ctx.fetch(url, {
            headers: { accept: "text/calendar, text/plain;q=0.9, */*;q=0.5", "user-agent": "Gale calendar reader" },
            redirect: "follow",
            signal: AbortSignal.timeout(TIMEOUT_MS),
        })
    } catch {
        throw new AppError("Couldn’t reach the feed. Check the address and try again.", 502)
    }
    if (!response.ok) throw new AppError(`The feed answered ${response.status}. Check the address, or whether it needs a private link.`, 502)
    if (Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) throw new AppError("The feed is too large (over 5 MB).", 422)
    const text = await response.text()
    if (text.length > MAX_BYTES) throw new AppError("The feed is too large (over 5 MB).", 422)
    try {
        const events = parseIcs(text, ctx.timeZone)
        const name = text.replace(/\r?\n[ \t]/g, "").match(/^X-WR-CALNAME[^:\r\n]*:(.+)$/m)?.[1]?.trim().replace(/\\([\\;,])/g, "$1")
        return { events, name: name || undefined }
    } catch {
        throw new AppError("That address doesn’t return an iCalendar (.ics) feed. Look for a link named “Subscribe”, “iCal” or “Add to calendar”.", 422)
    }
}

/** Fetches one feed and saves the result. A failure keeps the previous events and records why. */
export async function refreshFeed(ctx: Ctx, feed: Feed): Promise<FeedStatus> {
    const previous = ctx.kv.get<Cache>(cacheKey(feed.id))
    const now = ctx.now().getTime()
    try {
        const { events } = await download(ctx, feed.url)
        // The feed may have been removed while it was downloading.
        if (listFeeds(ctx).some(f => f.id === feed.id)) ctx.kv.set<Cache>(cacheKey(feed.id), { fetchedAt: now, triedAt: now, events })
    } catch (error) {
        const message = error instanceof AppError ? error.message : "Couldn’t read the feed."
        if (listFeeds(ctx).some(f => f.id === feed.id)) {
            ctx.kv.set<Cache>(cacheKey(feed.id), { fetchedAt: previous?.fetchedAt ?? null, triedAt: now, events: previous?.events ?? [], error: message })
        }
    }
    return status(ctx, feed)
}

/** Refreshes every feed whose copy is stale (or all of them with `force`), in parallel. */
export async function refreshFeeds(ctx: Ctx, force = false) {
    const now = ctx.now().getTime()
    const stale = listFeeds(ctx).filter(feed => {
        const cache = ctx.kv.get<Cache>(cacheKey(feed.id))
        return force || !cache || now - cache.triedAt >= STALE_MS
    })
    await Promise.all(stale.map(feed => refreshFeed(ctx, feed)))
}

/** Adds a feed after checking that it really is one. The name defaults to the calendar's own. */
export async function addFeed(ctx: Ctx, input: AddFeedInput): Promise<FeedStatus> {
    const { url, name, color } = parse(AddFeedInput, input)
    const feeds = listFeeds(ctx)
    if (feeds.length >= MAX_FEEDS) throw new AppError(`Gale holds at most ${MAX_FEEDS} event feeds. Remove one first.`, 409)
    if (feeds.some(f => f.url === url)) throw new AppError("That feed is already added.", 409)
    const downloaded = await download(ctx, url)
    const now = ctx.now().getTime()
    const used = new Set(feeds.map(f => f.color))
    const feed: Feed = {
        id: crypto.randomUUID().slice(0, 8),
        name: name ?? downloaded.name?.slice(0, 100) ?? new URL(url).hostname,
        url,
        color: color ?? FEED_COLORS.find(c => !used.has(c)) ?? FEED_COLORS[feeds.length % FEED_COLORS.length]!,
        addedAt: now,
    }
    ctx.kv.set(FEEDS, [...listFeeds(ctx), feed])
    ctx.kv.set<Cache>(cacheKey(feed.id), { fetchedAt: now, triedAt: now, events: downloaded.events })
    return status(ctx, feed)
}

/** Renames or recolors a feed, or points it at a new address (which is fetched again). */
export async function updateFeed(ctx: Ctx, id: string, input: UpdateFeedInput): Promise<FeedStatus> {
    const changes = parse(UpdateFeedInput, input)
    const feed = findFeed(ctx, id)
    if (changes.url && changes.url !== feed.url && listFeeds(ctx).some(f => f.url === changes.url)) {
        throw new AppError("That feed is already added.", 409)
    }
    const updated: Feed = { ...feed, ...Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined)) }
    ctx.kv.set(FEEDS, listFeeds(ctx).map(f => f.id === id ? updated : f))
    if (changes.url && changes.url !== feed.url) {
        ctx.kv.delete(cacheKey(id))
        return refreshFeed(ctx, updated)
    }
    return status(ctx, updated)
}

export function removeFeed(ctx: Ctx, id: string) {
    findFeed(ctx, id)
    ctx.kv.set(FEEDS, listFeeds(ctx).filter(f => f.id !== id))
    ctx.kv.delete(cacheKey(id))
    return { removed: true as const }
}

const sameEvent = (event: Pick<FeedEvent, "title" | "start">) =>
    `${event.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()}\n${event.start}`

/** Hides an event from the events page, whichever feeds list it. Dismissing twice is fine. */
export function dismissEvent(ctx: Ctx, input: DismissInput) {
    const { title, start } = parse(DismissInput, input)
    const now = ctx.now().getTime()
    const startMs = (s: string) => s.length === 10 ? startOfDayInZone(s, ctx.timeZone).getTime() : Date.parse(s)
    const kept = Object.entries(ctx.kv.get<Dismissed>(DISMISSED) ?? {}).filter(([, d]) => now - startMs(d.start) < KEEP_DISMISSED_MS)
    ctx.kv.set<Dismissed>(DISMISSED, { ...Object.fromEntries(kept), [sameEvent({ title, start })]: { title, start, dismissedAt: now } })
    return { dismissed: true as const }
}

/** Shows a dismissed event again. */
export function restoreEvent(ctx: Ctx, input: DismissInput) {
    const { title, start } = parse(DismissInput, input)
    const dismissed = ctx.kv.get<Dismissed>(DISMISSED) ?? {}
    delete dismissed[sameEvent({ title, start })]
    ctx.kv.set(DISMISSED, dismissed)
    return { restored: true as const }
}

/**
 * Upcoming events from every feed, in order, for `days` days from `from`.
 * Stale feeds are fetched first; one that fails shows its last copy.
 * The same event listed by two feeds (same title and start) appears once.
 * Dismissed events are left out, or marked with `includeDismissed`.
 */
export async function getEvents(ctx: Ctx, options: { from?: string; days?: number; refresh?: boolean; feed?: string; includeDismissed?: boolean } = {}): Promise<EventsResponse> {
    if (options.from !== undefined && !isDay(options.from)) throw new AppError("Use a date like 2026-12-19.", 400)
    const from: Day = options.from ?? today(ctx)
    const days = Math.min(366, Math.max(1, Math.round(options.days ?? 60)))
    if (options.feed) findFeed(ctx, options.feed)
    await refreshFeeds(ctx, options.refresh)

    const start = startOfDayInZone(from, ctx.timeZone)
    const end = startOfDayInZone(addDays(from, days), ctx.timeZone)
    const merged = new Map<string, FeedEvent>()
    for (const feed of listFeeds(ctx)) {
        if (options.feed && feed.id !== options.feed) continue
        const cache = ctx.kv.get<Cache>(cacheKey(feed.id))
        for (const occurrence of expand(cache?.events ?? [], start, end, ctx.timeZone)) {
            const { event } = occurrence
            const item: FeedEvent = {
                id: `${feed.id}:${event.uid}:${occurrence.key}`,
                feeds: [feed.id],
                title: event.title,
                allDay: occurrence.allDay,
                start: occurrence.start,
                end: occurrence.end,
                ...(event.location ? { location: event.location } : {}),
                ...(event.url ? { url: event.url } : {}),
                ...(event.description ? { description: event.description } : {}),
            }
            const key = sameEvent(item)
            const existing = merged.get(key)
            if (!existing) merged.set(key, item)
            else if (!existing.feeds.includes(feed.id)) {
                existing.feeds.push(feed.id)
                existing.location ??= item.location
                existing.url ??= item.url
                existing.description ??= item.description
            }
        }
    }
    const dismissed = ctx.kv.get<Dismissed>(DISMISSED) ?? {}
    for (const [key, event] of merged) {
        if (!dismissed[key]) continue
        if (options.includeDismissed) event.dismissed = true
        else merged.delete(key)
    }
    const instant = (event: FeedEvent) => event.allDay ? startOfDayInZone(event.start, ctx.timeZone).getTime() : Date.parse(event.start)
    const events = [...merged.values()].sort((a, b) => instant(a) - instant(b) || Number(b.allDay) - Number(a.allDay) || a.title.localeCompare(b.title))
    return { from, days, feeds: feedStatuses(ctx), events }
}
