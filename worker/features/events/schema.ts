import { z } from "zod"

// Shared by the Worker (validation) and the web app (types). Keep it pure: no Worker imports.

/**
 * Event feeds are iCalendar (.ics) subscriptions from anywhere that publishes one:
 * Luma, Meetup, Eventbrite, Partiful, sports teams, venues, public Google calendars.
 * Gale fetches each feed, keeps a copy, and shows every feed's events on one page.
 */

export const FEED_COLORS = ["#4f86f7", "#e8743b", "#19a979", "#d64d8a", "#945ecf", "#c9a227", "#13a4b4", "#6c757d"] as const

const Url = z.string().trim().min(1, "Paste the feed’s address.").max(2000, "That address is too long.")
    // webcal:// is how most sites link to a subscription; it's https underneath.
    .transform(url => url.replace(/^webcals?:\/\//i, "https://"))
    .refine(url => { try { return ["http:", "https:"].includes(new URL(url).protocol) } catch { return false } },
        "Use a feed address starting with https://, http:// or webcal://.")

const Name = z.string().trim().min(1, "Name the feed.").max(100, "Use a shorter name.")
const Color = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a color like #4f86f7.")

export const AddFeedInput = z.object({ url: Url, name: Name.optional(), color: Color.optional() })
export type AddFeedInput = z.input<typeof AddFeedInput>

export const UpdateFeedInput = z.object({ name: Name.optional(), color: Color.optional(), url: Url.optional() })
export type UpdateFeedInput = z.input<typeof UpdateFeedInput>

export type Feed = { id: string; name: string; url: string; color: string; addedAt: number }

/** A feed with how its last fetch went. */
export type FeedStatus = Feed & {
    /** When Gale last fetched the feed successfully (ms), or null if never. */
    fetchedAt: number | null
    /** Why the last fetch failed; Gale keeps showing the events it had. */
    error?: string
    /** How many events (before expanding repeats) the feed has. */
    count: number
}

export type FeedEvent = {
    /** Stable across refreshes: feed, event UID and occurrence. */
    id: string
    /** Every feed that lists this event (the same event can come from several). */
    feeds: string[]
    title: string
    allDay: boolean
    /** ISO instant, or YYYY-MM-DD for all-day events. */
    start: string
    /** ISO instant, or YYYY-MM-DD (exclusive) for all-day events. */
    end: string
    location?: string
    url?: string
    description?: string
    /** Felix dismissed it: clients hide it unless asked to show dismissed events. */
    dismissed?: true
}

/** Names an event to dismiss or restore: its title and start, as listed. Covers every feed that lists it. */
export const DismissInput = z.object({
    title: z.string().min(1).max(2000),
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/, "Use the event's start as listed (an ISO instant or YYYY-MM-DD)."),
})
export type DismissInput = z.input<typeof DismissInput>

export const EventsQuery = z.object({
    /** First day to show (YYYY-MM-DD); default today. */
    from: z.string().optional(),
    /** How many days to show; default 60. */
    days: z.coerce.number().int().min(1).max(366).optional(),
    /** "1" to fetch every feed now instead of using copies under 30 minutes old. */
    refresh: z.enum(["0", "1"]).optional(),
})

export type EventsResponse = { from: string; days: number; feeds: FeedStatus[]; events: FeedEvent[] }
