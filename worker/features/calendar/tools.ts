import { z } from "zod"
import { today } from "../../lib/context"
import { run, type RegisterTools } from "../../lib/mcp"
import { createEvent, deleteEvent, getEvents, parseDay, updateEvent } from "./service"

const time = z.string().describe("ISO date-time with offset, like \"2026-12-15T09:00:00-08:00\" (get_today gives the current offset), or \"YYYY-MM-DD\" for all-day events")

/** Google Calendar event ids are base32hex (0-9, a-v). */
function newEventId() {
    const alphabet = "0123456789abcdefghijklmnopqrstuv"
    return Array.from(crypto.getRandomValues(new Uint8Array(26)), byte => alphabet[byte % 32]).join("")
}

export const calendarTools: RegisterTools = (server, ctx) => {
    server.registerTool("list_events", {
        description: "Events on Felix's Google Calendar for a range of days.",
        inputSchema: z.object({
            start: z.string().optional().describe("First day, YYYY-MM-DD (default today)"),
            days: z.number().int().min(1).max(62).optional().describe("How many days (default 7)"),
        }),
        annotations: { readOnlyHint: true },
    }, ({ start, days }) => run(() => getEvents(ctx, start ? parseDay(start) : today(ctx), days ?? 7)))

    server.registerTool("create_event", {
        description: "Add an event to Felix's Google Calendar. For all-day events, end is the last day (inclusive).",
        inputSchema: z.object({
            summary: z.string().min(1), start: time, end: time, all_day: z.boolean().default(false),
            description: z.string().optional(), location: z.string().optional(),
        }),
    }, input => run(() => createEvent(ctx, { ...input, id: newEventId() })))

    server.registerTool("update_event", {
        description: "Change an event. Pass every field (as from list_events), since the event is replaced.",
        inputSchema: z.object({
            id: z.string(), etag: z.string().optional(), summary: z.string().min(1), start: time, end: time, all_day: z.boolean(),
            description: z.string().optional(), location: z.string().optional(), tags: z.array(z.string()).optional(),
        }),
        annotations: { idempotentHint: true },
    }, input => run(() => updateEvent(ctx, input)))

    server.registerTool("delete_event", {
        description: "Delete an event from Felix's calendar.",
        inputSchema: z.object({ id: z.string(), etag: z.string().optional() }),
        annotations: { destructiveHint: true },
    }, ({ id, etag }) => run(() => deleteEvent(ctx, id, etag)))
}
