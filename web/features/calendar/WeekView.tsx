import { useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { addDays, type Day } from "../../../shared/time"
import type { CalendarEvent } from "../../../worker/features/calendar/schema"
import { googleConnectUrl } from "../../api/client"
import { onLinkClick } from "../../shell/router"
import { localDay, useNow } from "../../shell/time"
import { effectiveTags, eventBackground } from "./backgrounds"
import { EventDialog, type EditorTarget } from "./EventDialog"
import { useEvents, useRefreshCalendars } from "./hooks"
import { eventRange, layoutDay } from "./layout"

const clock = (date: Date) => date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

/** Day columns with an hour grid. Click empty time to add an event; click an event to edit it. */
export function WeekView({ start, days, headings = true }: { start: Day; days: number; headings?: boolean }) {
    const [editing, setEditing] = useState<EditorTarget | null>(null)
    const query = useEvents(start, days, { paused: editing !== null })
    const refresh = useRefreshCalendars()
    const scroller = useRef<HTMLDivElement>(null)
    const now = useNow()
    const today = localDay(now)

    // Start scrolled to the bottom (the evening), as the calendar always has: once, as soon as the
    // hour grid is on screen, before the browser paints it. Later refreshes keep the reader's position.
    const scrolled = useRef(false)
    useLayoutEffect(() => {
        if (scrolled.current || !scroller.current) return
        scrolled.current = true
        scroller.current.scrollTop = scroller.current.scrollHeight
    })

    if (query.data && !query.data.connected) {
        return <div className="pad">
            <p>Connect Google Calendar to see and edit your events.</p>
            <a href={googleConnectUrl(["tasks", "calendar", "gmail"])}>Connect Google Calendar</a>
        </div>
    }
    const events = query.data?.events ?? []
    const dayList = Array.from({ length: days }, (_, offset) => addDays(start, offset))
    const openNew = (day: Day, track: HTMLElement, clientY: number) => {
        const slot = Math.floor((clientY - track.getBoundingClientRect().top) / track.offsetHeight * 48)
        setEditing({ event: null, day, minutes: Math.max(0, Math.min(1410, slot * 30)) })
    }

    return <div className="gcal-content scroll" ref={scroller}>
        {(query.data?.error || query.error) && <p className="gcal-error pad" role="status">
            {query.data?.error ?? query.error?.message}{" "}
            <a href={googleConnectUrl(["tasks", "calendar", "gmail"])}>Reconnect Google Calendar</a>
        </p>}
        <div className={`gcal-days${days > 1 ? " gcal-week-days" : ""}`} style={{ "--days": days } as CSSProperties}>
            <div className="gcal-hour-gutter" aria-hidden="true" />
            <div className="gcal-hours">
                {HOURS.map(hour => <div key={hour} className="gcal-hour" style={{ top: `${hour / 24 * 100}%` }}>
                    <span>{String(hour).padStart(2, "0")}</span>
                </div>)}
            </div>
            {dayList.map(day => <div className="gcal-day" key={day}>
                {headings && days > 1 && <a className="gcal-day-heading" href={`/diary/${day}`} onClick={onLinkClick}>
                    {new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}
                </a>}
                <div className="gcal-track" onClick={e => { if (e.target === e.currentTarget) openNew(day, e.currentTarget, e.clientY) }}>
                    {layoutDay(events, day).map(block => <EventButton key={block.event.id} event={block.event} onOpen={() => setEditing({ event: block.event, day, minutes: 0 })} style={{
                        top: `${block.start / 1440 * 100}%`, height: `${(block.end - block.start) / 1440 * 100}%`,
                        left: `${block.lane / block.lanes * 100}%`,
                        width: block.lane === block.lanes - 1 ? `${100 / block.lanes}%` : `calc(${100 / block.lanes}% - 2px)`,
                    }} />)}
                    {day === today && <div className="gcal-now" style={{ top: `${(now.getHours() * 60 + now.getMinutes()) / 1440 * 100}%` }} />}
                </div>
            </div>)}
        </div>
        {editing && <EventDialog target={editing} onClose={() => setEditing(null)} onSaved={refresh} />}
    </div>
}

function EventButton({ event, style, onOpen }: { event: CalendarEvent; style: CSSProperties; onOpen: () => void }) {
    const [from, to] = eventRange(event)
    return <button type="button" className="gcal-event" title={event.summary ?? "Busy"} onClick={onOpen}
        style={{ ...style, ...eventBackground(effectiveTags(event)) }}>
        <span>{event.summary || "Busy"}</span>
        <span className="gcal-event-time">{clock(from)}–{clock(to)}</span>
    </button>
}
