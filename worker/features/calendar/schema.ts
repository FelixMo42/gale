import { z } from "zod"

export type EventTime = { date?: string; dateTime?: string; timeZone?: string }

export type CalendarEvent = {
    id: string; summary?: string; description?: string; location?: string; htmlLink?: string
    start: EventTime; end: EventTime
    status?: string; recurringEventId?: string; etag?: string; eventType?: string
    extendedProperties?: { private?: Record<string, string>; shared?: Record<string, string> }
    /** Tags saved on this occurrence (Gale's private metadata). */
    tags?: string[]
    /** Tags saved on the recurring series this occurrence belongs to. */
    seriesTags?: string[]
}

export type CalendarResponse = {
    connected: boolean
    events: CalendarEvent[]
    error?: string
}

export const EventsQuery = z.object({
    start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a valid date."),
    days: z.coerce.number().int().min(1).max(42).default(7),
})

const id = z.string().min(1, "Choose an event.")
const etag = z.string().optional()

/** Create or fully edit an event. Times are ISO instants, or YYYY-MM-DD for all-day events (end inclusive). */
export const EventInput = z.object({
    id, etag,
    summary: z.string(),
    start: z.string(),
    end: z.string(),
    all_day: z.boolean(),
    description: z.string().optional(),
    location: z.string().optional(),
    tags: z.array(z.string()).optional(),
})
export type EventInput = z.infer<typeof EventInput>

/** Change only the tags of an event, or of its whole recurring series. */
export const TagsInput = z.object({
    id, etag,
    tags_only: z.literal(true),
    whole_series: z.literal(true).optional(),
    tags: z.array(z.string()),
})
export type TagsInput = z.infer<typeof TagsInput>

export const EventPatch = z.union([TagsInput, EventInput])
