import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useMemo, useState, type FormEvent } from "react"
import { addDays, daysBetween, type Day } from "../../../shared/time"
import type { EventsResponse, FeedEvent, FeedStatus } from "../../../worker/features/events/schema"
import { api } from "../../api/client"
import { onLinkClick } from "../../shell/router"
import { localDay, useNow } from "../../shell/time"
import type { WidgetDef } from "../../shell/widget"

const HIDDEN_KEY = "gale.events.hidden"
const STEP_DAYS = 60

function useEvents(days: number) {
    return useQuery({
        queryKey: ["events", days],
        queryFn: () => api.events.list({ days }),
        // Feeds are fetched again on the server when their copy is 30 minutes old.
        refetchInterval: 10 * 60 * 1000,
        placeholderData: previous => previous,
    })
}

/** Feeds hidden on this device (the toggles above the list). */
function useHiddenFeeds() {
    const [hidden, setHidden] = useState<string[]>(() => {
        try { return JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? "[]") as string[] } catch { return [] }
    })
    const toggle = (id: string) => setHidden(current => {
        const next = current.includes(id) ? current.filter(h => h !== id) : [...current, id]
        localStorage.setItem(HIDDEN_KEY, JSON.stringify(next))
        return next
    })
    return [hidden, toggle] as const
}

/** The local day an event is listed under: the day it starts, or today for one already under way. */
function listDay(event: FeedEvent, today: Day): Day {
    const day = event.allDay ? event.start : localDay(new Date(event.start))
    return day < today ? today : day
}

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })

function shortDate(day: Day) {
    const [y, m, d] = day.split("-").map(Number) as [number, number, number]
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })
}

function dayHeading(day: Day, today: Day) {
    const offset = daysBetween(today, day)
    if (offset === 0) return "Today"
    if (offset === 1) return "Tomorrow"
    const [y, m, d] = day.split("-").map(Number) as [number, number, number]
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(undefined, {
        weekday: "long", month: "long", day: "numeric", timeZone: "UTC",
        ...(y !== Number(today.slice(0, 4)) ? { year: "numeric" } : {}),
    })
}

/** "7:00 PM – 9:00 PM", "All day", "Until Dec 22", "Started Dec 18 · until 9:00 PM" */
function when(event: FeedEvent, day: Day) {
    if (event.allDay) {
        const last = addDays(event.end, -1)
        if (last <= event.start) return "All day"
        return event.start < day ? `Until ${shortDate(last)}` : `${shortDate(event.start)} – ${shortDate(last)}`
    }
    const startDay = localDay(new Date(event.start))
    const endDay = localDay(new Date(Math.max(Date.parse(event.start), Date.parse(event.end) - 1)))
    const end = event.end === event.start ? "" : endDay === startDay ? ` – ${time(event.end)}` : ` – ${shortDate(endDay)} ${time(event.end)}`
    if (startDay < day) return `Started ${shortDate(startDay)}${end ? ` · until${end.slice(2)}` : ""}`
    return time(event.start) + end
}

function FeedDots({ ids, feeds }: { ids: string[]; feeds: Map<string, FeedStatus> }) {
    return <span className="feed-dots">
        {ids.map(id => <span key={id} className="feed-dot" style={{ background: feeds.get(id)?.color ?? "#999" }} title={feeds.get(id)?.name} />)}
    </span>
}

function EventItem({ event, day, feeds, onDismiss }: { event: FeedEvent; day: Day; feeds: Map<string, FeedStatus>; onDismiss: (event: FeedEvent, dismiss: boolean) => void }) {
    const names = event.feeds.map(id => feeds.get(id)?.name).filter(Boolean).join(", ")
    return <li className={`feed-event${event.dismissed ? " feed-event-dismissed" : ""}`}>
        <FeedDots ids={event.feeds} feeds={feeds} />
        <div className="feed-event-body">
            <div className="feed-event-when">{when(event, day)}</div>
            {event.url
                ? <a className="feed-event-title" href={event.url} target="_blank" rel="noreferrer">{event.title}</a>
                : <span className="feed-event-title">{event.title}</span>}
            {event.location && <div className="feed-event-meta">{event.location}</div>}
            <div className="feed-event-meta">{names}</div>
            {event.description && <details>
                <summary>Details</summary>
                <p>{event.description}</p>
            </details>}
        </div>
        {event.dismissed
            ? <button type="button" className="feed-event-restore" onClick={() => onDismiss(event, false)}>Restore</button>
            : <button type="button" className="feed-event-dismiss" onClick={() => onDismiss(event, true)}
                title="Dismiss: hide this event" aria-label={`Dismiss ${event.title}`}>×</button>}
    </li>
}

/** Every feed's events on one page, grouped by day, with per-feed toggles and a filter. */
function EventsList() {
    const client = useQueryClient()
    const [days, setDays] = useState(STEP_DAYS)
    const { data, error, isFetching } = useEvents(days)
    const [hidden, toggle] = useHiddenFeeds()
    const [filter, setFilter] = useState("")
    const today = localDay(useNow())
    const refresh = useMutation({
        mutationFn: () => api.events.list({ days, refresh: true }),
        onSuccess: result => {
            client.setQueryData(["events", days], result)
            void client.invalidateQueries({ queryKey: ["events"] })
        },
    })

    const [showDismissed, setShowDismissed] = useState(false)
    const [undo, setUndo] = useState<FeedEvent | null>(null)
    const dismiss = useMutation({
        mutationFn: async ({ event, dismissed }: { event: FeedEvent; dismissed: boolean }): Promise<unknown> =>
            dismissed ? api.events.dismiss({ title: event.title, start: event.start }) : api.events.restore({ title: event.title, start: event.start }),
        // Hide (or show) it at once; the next refetch confirms.
        onMutate: ({ event, dismissed }) => {
            client.setQueriesData<EventsResponse>({ queryKey: ["events"] }, current => current?.events ? {
                ...current,
                events: current.events.map(e => e.title === event.title && e.start === event.start
                    ? (({ dismissed: _, ...rest }) => dismissed ? { ...rest, dismissed: true as const } : rest)(e)
                    : e),
            } : current)
            setUndo(dismissed ? event : null)
        },
        onSettled: () => client.invalidateQueries({ queryKey: ["events"] }),
    })
    const onDismiss = (event: FeedEvent, dismissed: boolean) => dismiss.mutate({ event, dismissed })

    const feeds = useMemo(() => new Map((data?.feeds ?? []).map(feed => [feed.id, feed])), [data])
    const dismissedCount = data?.events.filter(event => event.dismissed).length ?? 0
    const groups = useMemo(() => {
        const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
        const shown = (data?.events ?? []).filter(event =>
            (showDismissed || !event.dismissed)
            && event.feeds.some(id => !hidden.includes(id))
            && words.every(word => `${event.title} ${event.location ?? ""} ${event.description ?? ""}`.toLowerCase().includes(word)))
        const byDay = new Map<Day, FeedEvent[]>()
        for (const event of shown) {
            const day = listDay(event, today)
            byDay.set(day, [...byDay.get(day) ?? [], event])
        }
        return [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b))
    }, [data, hidden, filter, today, showDismissed])

    if (!data) return <p className="pad grey">{error ? error.message : "Loading events…"}</p>

    return <section className="events-list">
        <header className="events-header">
            <h1>Events</h1>
            <input type="search" value={filter} onChange={event => setFilter(event.target.value)} placeholder="Filter events" />
            <button type="button" disabled={refresh.isPending} onClick={() => refresh.mutate()} title="Fetch every feed now">
                {refresh.isPending ? "Refreshing…" : "Refresh"}
            </button>
        </header>
        {(data.feeds.length > 1 || dismissedCount > 0) && <div className="feed-toggles">
            {data.feeds.length > 1 && data.feeds.map(feed => <label key={feed.id} className="feed-toggle">
                <input type="checkbox" checked={!hidden.includes(feed.id)} onChange={() => toggle(feed.id)} />
                <span className="feed-dot" style={{ background: feed.color }} />
                {feed.name}
            </label>)}
            {dismissedCount > 0 && <label className="feed-toggle feed-toggle-dismissed">
                <input type="checkbox" checked={showDismissed} onChange={() => setShowDismissed(show => !show)} />
                Show {dismissedCount} dismissed
            </label>}
        </div>}
        {undo && <div className="events-undo" role="status">
            <span>Dismissed “{undo.title}”.</span>
            <button type="button" onClick={() => onDismiss(undo, false)}>Undo</button>
            <button type="button" onClick={() => setUndo(null)} aria-label="Close">×</button>
        </div>}
        {(refresh.error ?? dismiss.error) && <p className="error pad" role="alert">{(refresh.error ?? dismiss.error)!.message}</p>}
        <div className="events-scroll">
            {data.feeds.length === 0
                ? <p className="pad grey">No event feeds yet. Add an iCalendar feed (from Luma, Meetup, Eventbrite, a venue or a team) to see its events here.</p>
                : groups.length === 0
                    ? <p className="pad grey">{filter || hidden.length ? "No events match." : `No events in the next ${data.days} days.`}</p>
                    : groups.map(([day, events]) => <div key={day} className="events-day">
                        <h2>{dayHeading(day, today)}</h2>
                        <ul>{events.map(event => <EventItem key={event.id} event={event} day={day} feeds={feeds} onDismiss={onDismiss} />)}</ul>
                    </div>)}
            {data.feeds.length > 0 && days < 366 && <div className="pad center">
                <button type="button" disabled={isFetching} onClick={() => setDays(d => Math.min(366, d + STEP_DAYS * 2))}>
                    {isFetching ? "Loading…" : "Show later events"}
                </button>
            </div>}
        </div>
    </section>
}

function ago(ms: number | null) {
    if (!ms) return "never fetched"
    const minutes = Math.round((Date.now() - ms) / 60000)
    if (minutes < 1) return "updated just now"
    if (minutes < 60) return `updated ${minutes} min ago`
    const hours = Math.round(minutes / 60)
    return hours < 24 ? `updated ${hours} h ago` : `updated ${Math.round(hours / 24)} d ago`
}

/** Add, recolor and remove feeds. */
function Feeds() {
    const client = useQueryClient()
    const { data } = useQuery({ queryKey: ["events", "feeds"], queryFn: api.events.feeds })
    const [url, setUrl] = useState("")
    const [name, setName] = useState("")
    const changed = () => client.invalidateQueries({ queryKey: ["events"] })
    const add = useMutation({
        mutationFn: api.events.addFeed,
        onSuccess: () => { setUrl(""); setName(""); void changed() },
    })
    const update = useMutation({ mutationFn: ({ id, color }: { id: string; color: string }) => api.events.updateFeed(id, { color }), onSuccess: changed })
    const remove = useMutation({ mutationFn: api.events.removeFeed, onSuccess: changed })

    const submit = (event: FormEvent) => {
        event.preventDefault()
        add.mutate({ url: url.trim(), ...(name.trim() ? { name: name.trim() } : {}) })
    }
    const problem = add.error ?? update.error ?? remove.error

    return <div className="passkeys event-feeds">
        <ul>
            {data?.feeds.length === 0 && <li><small>No feeds yet.</small></li>}
            {data?.feeds.map(feed => <li key={feed.id}>
                <input type="color" value={feed.color} aria-label={`Color for ${feed.name}`}
                    onChange={event => update.mutate({ id: feed.id, color: event.target.value })} />
                <span className="event-feed-name" title={feed.url}>{feed.name}</span>
                <small className={feed.error ? "error" : undefined} title={feed.error}>
                    {feed.count} events, {feed.error ? `last try failed: ${feed.error}` : ago(feed.fetchedAt)}
                </small>
                <button type="button" disabled={remove.isPending} onClick={() => {
                    if (confirm(`Remove “${feed.name}”? Its events will disappear from this page.`)) remove.mutate(feed.id)
                }}>Remove</button>
            </li>)}
        </ul>
        <form onSubmit={submit}>
            <input value={url} onChange={event => setUrl(event.target.value)} placeholder="https:// or webcal:// feed address" required />
            <input value={name} onChange={event => setName(event.target.value)} placeholder="Name (optional)" maxLength={100} />
            <button type="submit" disabled={add.isPending}>{add.isPending ? "Checking…" : "Add feed"}</button>
        </form>
        <p><small>Look for “Subscribe”, “iCal” or “Add to calendar” on Luma, Meetup, Eventbrite or a venue’s site, and copy the link.</small></p>
        {problem && <p className="error" role="alert">{problem.message}</p>}
    </div>
}

/** The next week of feed events, for a sidebar. Links to the events page. */
function Upcoming() {
    const { data } = useEvents(STEP_DAYS)
    const today = localDay(useNow())
    const [hidden] = useHiddenFeeds()
    if (!data) return null
    const feeds = new Map(data.feeds.map(feed => [feed.id, feed]))
    const soon = data.events.filter(event => !event.dismissed && event.feeds.some(id => !hidden.includes(id)) && listDay(event, today) < addDays(today, 7)).slice(0, 8)
    return <section className="task-list upcoming-events">
        <ul>
            {soon.length === 0 && <li><span className="grey">Nothing this week.</span></li>}
            {soon.map(event => {
                const day = listDay(event, today)
                return <li key={event.id}>
                    <span className="task-title">
                        <FeedDots ids={event.feeds} feeds={feeds} />{" "}
                        {event.url ? <a href={event.url} target="_blank" rel="noreferrer">{event.title}</a> : event.title}
                    </span>
                    <time>{dayHeading(day, today)} · {when(event, day)}</time>
                </li>
            })}
        </ul>
        <a className="pad upcoming-more" href="/events" onClick={onLinkClick}>All events</a>
    </section>
}

export const eventsWidgets: WidgetDef[] = [
    { id: "events.list", title: "Events", sizes: ["main"], component: EventsList },
    { id: "events.feeds", title: "Event feeds", sizes: ["sidebar", "main"], component: Feeds },
    { id: "events.upcoming", title: "Upcoming events", sizes: ["sidebar"], component: Upcoming },
]

