import { cached_calendar_events, calendar_connected, calendar_event_tags, event_dates, events_on_day, get_calendar_events, parse_calendar_date, type CalendarEvent } from "./utils/google_calendar.ts"
import { add_days, format_date_file } from "./utils/time.ts"
import { range } from "./utils/math.ts"

export function layout_day_events(events: CalendarEvent[], day: Date) {
    const midnight = new Date(day.getFullYear(), day.getMonth(), day.getDate()), tomorrow = add_days(midnight, 1)
    const minutes = (date: Date) => date.getHours() * 60 + date.getMinutes()
    const blocks = events_on_day(events, day).filter(event => event.start.dateTime).map(event => {
        const [from, to] = event_dates(event)
        return { event, start: from <= midnight ? 0 : minutes(from), end: to >= tomorrow ? 1440 : minutes(to), lane: 0, lanes: 1 }
    }).sort((a, b) => a.start - b.start || b.end - a.end)
    let group: typeof blocks = [], ends: number[] = [], group_end = -1
    const finish = () => group.forEach(block => { block.lanes = ends.length })
    for (const block of blocks) {
        if (block.start >= group_end) { finish(); group = []; ends = []; group_end = -1 }
        let lane = ends.findIndex(end => end <= block.start)
        if (lane < 0) lane = ends.length
        ends[lane] = block.end
        block.lane = lane
        group.push(block)
        group_end = Math.max(group_end, block.end)
    }
    finish()
    return blocks
}

const white_tint = "rgba(255, 255, 255, 0.5)"
const social_tint = "rgba(0, 0, 155, 0.4)"
const green_tint = "rgba(0, 155, 0, 0.4)"
const dark_green_tint = "#00452699"
const event_images: { tags: string[]; image: string; tint?: string; filter?: string; placement?: string; zoom?: number; exact_title?: boolean }[] = [
    { tags: ["wake up"], image: "sun.png", exact_title: true },
    { tags: ["go to sleep"], image: "night.png", exact_title: true },
    { tags: ["train", "drive", "bus"], image: "rail.png", placement: "repeat-y right center / 50%" },
    { tags: ["writers block"], image: "books.png", tint: "rgba(255, 255, 0, 0.5)" },
    { tags: ["exercise", "exersize"], image: "heart.jpg", tint: white_tint },
    { tags: ["42"], image: "e42.png", tint: white_tint },
    { tags: ["pse1", "pc"], image: "protection_civile.png", tint: white_tint },
    { tags: ["work"], image: "work.png", tint: dark_green_tint },
    { tags: ["lunch", "dinner"], image: "food.png", tint: green_tint },
    { tags: ["meeting"], image: "meeting.png", tint: "rgba(255, 0, 0, 0.6)" },
    { tags: ["baby"], image: "charles.png", tint: social_tint },
    { tags: ["rats"], image: "/static/event-backgrounds/wallhaven-d85qlj.jpg", tint: "rgba(0, 0, 155, 0.3)", filter: "brightness(1.12)", exact_title: true },
    { tags: ["media"], image: "/static/event-backgrounds/degas-ballet-rehearsal.jpg", tint: social_tint, exact_title: true },
    { tags: ["party"], image: "/static/event-backgrounds/feast-of-saint-nicholas.jpg", tint: social_tint, exact_title: true },
    { tags: ["nana"], image: "/static/event-backgrounds/nana-feast-prep.jpg", tint: dark_green_tint, placement: "no-repeat 34% 34% / cover", zoom: 1.5, exact_title: true },
    ...["eli", "kate", "max", "miles", "mallika"].map(name => ({
        tags: [name], image: `${name}.png`, tint: social_tint,
    })),
]

function legacy_event_tags(summary: string) {
    const name = summary.trim().toLowerCase()
    for (const { tags, exact_title } of event_images) {
        const tag = tags.find(tag => exact_title ? name === tag : name.includes(tag))
        if (tag) return [tag]
    }
    return []
}

function event_background_style(tags: string[]) {
    for (const tag of tags) {
        const match = event_images.find(entry => entry.tags.includes(tag.toLowerCase()))
        if (!match) continue
        const { image, tint, filter, zoom, placement = "no-repeat center / cover" } = match
        const image_url = image.startsWith("/") ? image : `/fs/.hidden/images/${image}`
        const background = `#e3eef6 url(${image_url}) ${placement}`
        return {
            "--gcal-event-background": tint ? `linear-gradient(${tint}, ${tint}), ${background}` : background,
            ...(filter ? { "--gcal-event-background-filter": filter } : {}),
            ...(zoom ? { "--gcal-event-background-zoom": zoom } : {}),
        }
    }
}

function EventButton({ event, style }: { event: CalendarEvent; style: JSX.CSSProperties }) {
    const [start, end] = event_dates(event)
    const clock = (date: Date) => date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
    const { extendedProperties, seriesTags, ...editor_event } = event
    const tags = calendar_event_tags(extendedProperties) ?? (seriesTags === undefined ? legacy_event_tags(event.summary ?? "") : [])
    const event_style = { ...style, ...event_background_style([...(seriesTags ?? []), ...tags]) }
    return <button type="button" class="gcal-event" style={event_style}
        data-calendar-event={JSON.stringify({ ...editor_event, tags, seriesTags })} title={event.summary ?? "Busy"}>
        <span safe>{event.summary || "Busy"}</span>
        <span class="gcal-event-time" safe>{clock(start)}–{clock(end)}</span>
    </button>
}

function DayColumn({ date, events, show_heading }: { date: Date; events: CalendarEvent[]; show_heading: boolean }) {
    return <div class="gcal-day">
        {show_heading && <a class="gcal-day-heading" href={`/diary/${format_date_file(date)}`} safe>{date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</a>}
        <div class="gcal-track" data-date={format_date_file(date)}>
            {layout_day_events(events, date).map(block => <EventButton event={block.event} style={{
                top: `${block.start / 1440 * 100}%`, height: `${(block.end - block.start) / 1440 * 100}%`,
                left: `${block.lane / block.lanes * 100}%`,
                width: block.lane === block.lanes - 1 ? `${100 / block.lanes}%` : `calc(${100 / block.lanes}% - 2px)`,
            }} />)}
        </div>
    </div>
}

export function CalendarContents({ date, days, events }: { date: Date; days: number; events: CalendarEvent[] }) {
    const is_week = days === 7
    return <div class={`gcal-days${is_week ? " gcal-week-days" : ""}`}>
        <div class="gcal-hour-gutter" aria-hidden="true"></div>
        <div class="gcal-hours">
            {range(24).map(hour => <div class="gcal-hour" style={{ top: `${hour / 24 * 100}%` }}><span>{String(hour).padStart(2, "0")}</span></div>)}
        </div>
        {range(days).map(offset => <DayColumn date={add_days(date, offset)} events={events} show_heading={is_week} />)}
    </div>
}

function ConnectCalendar({ return_to }: { return_to: string }) {
    return <div class="pad"><p>Connect Google Calendar to see and edit your events.</p>
        <a href={`/auth/google?calendar=1&return_to=${encodeURIComponent(return_to)}`}>Connect Google Calendar</a>
    </div>
}

function calendar_return_path(day: string, days: number, diary_day?: string | null) {
    if (diary_day && /^\d{4}-\d{2}-\d{2}$/.test(diary_day)) return `/diary/${diary_day}`
    return days === 7 ? `/agenda?date=${day}` : `/diary/${day}`
}

export function GoogleCalendarWidget({ date, days = 1, diary_date }: { date: Date; days?: number; diary_date?: Date }) {
    const day = format_date_file(date), connected = calendar_connected()
    const diary_day = diary_date && format_date_file(diary_date)
    const return_to = calendar_return_path(day, days, diary_day)
    const query = new URLSearchParams({ date: day, days: String(days) })
    if (diary_day) query.set("diary_date", diary_day)
    return <article class={`google-calendar flex col${days === 7 ? " gcal-week" : ""}`}>
        <div class="gcal-content scroll" hx-get={`/api/google/calendar?${query}`} hx-trigger="load, every 60s, calendar-changed from:body" hx-swap="innerHTML">
            {connected ? <CalendarContents date={date} days={days} events={cached_calendar_events(date, days)} /> : <ConnectCalendar return_to={return_to} />}
        </div>
    </article>
}

export async function calendar_content(req: Request) {
    const url = new URL(req.url), date = parse_calendar_date(url.searchParams.get("date") ?? format_date_file(new Date()))
    const days = url.searchParams.get("days") === "7" ? 7 : 1
    const return_to = calendar_return_path(format_date_file(date), days, url.searchParams.get("diary_date"))
    if (!calendar_connected()) return <ConnectCalendar return_to={return_to} />
    try { return <CalendarContents date={date} days={days} events={await get_calendar_events(date, days)} /> }
    catch (error) {
        return <><p class="gcal-error pad" role="status" safe>{error instanceof Error ? error.message : "Couldn’t load Google Calendar."}</p>
            <a class="pad" href={`/auth/google?calendar=1&return_to=${encodeURIComponent(return_to)}`}>Reconnect Google Calendar</a>
            <CalendarContents date={date} days={days} events={cached_calendar_events(date, days)} />
        </>
    }
}

export function CalendarEventDialog() {
    return <dialog id="calendar-event-dialog"><form id="calendar-event-form">
        <h2 id="calendar-event-heading">New event</h2>
        <label>Name<input name="summary" required maxlength={1024} /></label>
        <label>Tags (comma-separated)<input name="tags" placeholder="exercise, outdoors" maxlength={1024} /></label>
        <label class="gcal-checkbox"><input type="checkbox" name="all_day" />All day</label>
        <label>Start<input type="datetime-local" name="start" required /></label>
        <label>End<input type="datetime-local" name="end" required /></label>
        <p class="gcal-date-hint" hidden>For all-day events, include the last day in the end date.</p>
        <label>Location<input name="location" maxlength={1000} /></label>
        <label>Notes<textarea name="description" maxlength={8000} rows={3}></textarea></label>
        <p class="gcal-recurring-hint" hidden>Saves applies tags to the whole series. Use Save for edits to this occurrence.</p>
        <p class="gcal-form-error" role="alert"></p>
        <div class="gcal-form-actions"><button type="button" data-calendar-delete hidden>Delete</button><span class="flex"></span>
            <button type="button" data-calendar-cancel>Cancel</button><button type="submit">Save</button>
            <button type="submit" data-calendar-save-series formnovalidate hidden>Saves</button>
        </div>
    </form></dialog>
}
