import { useEffect } from "react"
import { addDays, startOfWeek } from "../../../shared/time"
import { navigate, onLinkClick } from "../../shell/router"
import { localDay } from "../../shell/time"
import type { WidgetDef, WidgetProps } from "../../shell/widget"
import { MonthGrid } from "./MonthGrid"
import { WeekView } from "./WeekView"

/** Shift + ← / → moves a week, unless you are typing or a dialog is open. */
function useWeekKeys(go: (weeks: number) => void) {
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing || !event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
            const target = event.target as HTMLElement
            if (target.isContentEditable || target.closest?.("input, textarea, select") || document.querySelector("dialog[open]")) return
            event.preventDefault()
            go(event.key === "ArrowLeft" ? -1 : 1)
        }
        document.addEventListener("keydown", onKey)
        return () => document.removeEventListener("keydown", onKey)
    }, [go])
}

/** The diary's week: the selected day's Monday–Sunday. */
function DiaryWeek({ day }: WidgetProps) {
    useWeekKeys(weeks => {
        const target = addDays(day, weeks * 7)
        navigate(`/diary/${target}?m=${target.slice(0, 7)}`)
    })
    return <WeekView start={startOfWeek(day)} days={7} />
}

/** Full-width week with navigation, at /agenda. */
function Agenda({ day }: WidgetProps) {
    const start = startOfWeek(day)
    useWeekKeys(weeks => navigate(`/agenda?date=${addDays(start, weeks * 7)}`))
    return <>
        <nav className="gcal-navigation">
            <a href={`/agenda?date=${addDays(start, -7)}`} onClick={onLinkClick}>Previous week</a>
            <a href={`/diary/${localDay()}`} onClick={onLinkClick}>Today</a>
            <a href={`/agenda?date=${addDays(start, 7)}`} onClick={onLinkClick}>Next week</a>
        </nav>
        <WeekView start={start} days={7} />
    </>
}

/** Just the selected day. */
function DayView({ day }: WidgetProps) {
    return <WeekView start={day} days={1} headings={false} />
}

export const calendarWidgets: WidgetDef[] = [
    { id: "calendar.month", title: "Month", sizes: ["sidebar"], component: MonthGrid },
    { id: "calendar.week", title: "Week", sizes: ["main"], component: DiaryWeek, className: "google-calendar" },
    { id: "calendar.agenda", title: "Agenda", sizes: ["main"], component: Agenda, className: "google-calendar" },
    { id: "calendar.day", title: "Day", sizes: ["sidebar", "main"], component: DayView, className: "google-calendar" },
]
