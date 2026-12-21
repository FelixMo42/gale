import { z } from "zod"
import { run, type RegisterTools } from "../../lib/mcp"
import { addFeed, dismissEvent, feedStatuses, getEvents, removeFeed, restoreEvent, updateFeed } from "./service"

export const eventsTools: RegisterTools = (server, ctx) => {
    server.registerTool("list_feed_events", {
        description: "Upcoming events from the event feeds Felix subscribes to in Gale (iCalendar feeds from sites like Luma, Meetup, "
            + "Eventbrite, venues or sports teams), merged and sorted. These are things he might go to, not his own calendar; "
            + "use list_events for his Google Calendar. Times are ISO instants; all-day events have YYYY-MM-DD dates with an exclusive end. "
            + "Each event lists the ids of the feeds it came from. Events Felix dismissed are left out unless include_dismissed is true.",
        inputSchema: z.object({
            from: z.string().optional().describe("First day, YYYY-MM-DD in Felix's time zone. Default today."),
            days: z.number().int().min(1).max(366).optional().describe("How many days to include. Default 60."),
            feed: z.string().optional().describe("Only this feed's events (an id from list_event_feeds)."),
            include_dismissed: z.boolean().optional().describe("Also list dismissed events, marked dismissed: true."),
        }),
        annotations: { readOnlyHint: true },
    }, ({ from, days, feed, include_dismissed }) => run(() => getEvents(ctx, { from, days, feed, includeDismissed: include_dismissed })))

    server.registerTool("dismiss_feed_event", {
        description: "Hide one event from the events page (Felix isn't interested). Give its title and start exactly as list_feed_events lists them. "
            + "Hides it in every feed that lists it; restore_feed_event undoes it.",
        inputSchema: z.object({ title: z.string(), start: z.string() }),
        annotations: { idempotentHint: true },
    }, input => run(() => dismissEvent(ctx, input)))

    server.registerTool("restore_feed_event", {
        description: "Show a dismissed event on the events page again. Give its title and start as list_feed_events (with include_dismissed) lists them.",
        inputSchema: z.object({ title: z.string(), start: z.string() }),
        annotations: { idempotentHint: true },
    }, input => run(() => restoreEvent(ctx, input)))

    server.registerTool("list_event_feeds", {
        description: "The event feeds Gale aggregates on its events page: id, name, address, color, when each was last fetched, and any fetch error.",
        annotations: { readOnlyHint: true },
    }, () => run(() => feedStatuses(ctx)))

    server.registerTool("add_event_feed", {
        description: "Subscribe Gale's events page to an iCalendar (.ics or webcal://) feed. Gale downloads it once to check it; "
            + "the name defaults to the calendar's own name.",
        inputSchema: z.object({
            url: z.string().describe("The feed address (https://, http:// or webcal://)."),
            name: z.string().optional().describe("A short name for the feed."),
        }),
    }, ({ url, name }) => run(() => addFeed(ctx, { url, name })))

    server.registerTool("update_event_feed", {
        description: "Rename an event feed, change its color (#rrggbb) or its address.",
        inputSchema: z.object({ id: z.string(), name: z.string().optional(), color: z.string().optional(), url: z.string().optional() }),
        annotations: { idempotentHint: true },
    }, ({ id, ...changes }) => run(() => updateFeed(ctx, id, changes)))

    server.registerTool("remove_event_feed", {
        description: "Unsubscribe from an event feed. Its events disappear from the events page.",
        inputSchema: z.object({ id: z.string() }),
        annotations: { destructiveHint: true },
    }, ({ id }) => run(() => removeFeed(ctx, id)))
}
