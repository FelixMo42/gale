import * as time from "./utils/time.ts"
import { range } from "./utils/math.ts"
import { cb, get, set } from "./utils/api.ts"
import { get_grow_streak } from "./utils/grow.ts"

export function CalendarWidget({ month }: { month?: string }) {
    const now = new Date()
    const month_value = month === undefined
        ? now.getFullYear() * 12 + now.getMonth() + 1
        : Number(month)
    const m = (month_value - 1) % 12 + 1
    const y = (month_value - m) / 12
    const month_date = new Date(y, m - 1, 1)
    const month_offset = 1 - time.get_day(month_date)
    const month_name = month_date.toLocaleString('en-US', { month: 'long' })

    return <article>
        <label>
            <a href={`?m=${y * 12 + m - 1}`}>{"<"}</a>
            <div class="flex">{month_name} {y}</div>
            <a href={`?m=${y * 12 + m + 1}`}>{">"}</a>
        </label>
        {range(6).map(week => <div class="row">
            {range(7).map(day => {
                const days_since_start = week * 7 + day + month_offset
                const date = new Date(y, m - 1, days_since_start)
                return <a
                    class={`day ${get_calendar_day_class(date)}`}
                    href={`/diary/${time.format_date_file(date)}${month === undefined ? "" : `?m=${month_value}`}`}
                >{date.getDate()}</a>
            })}
        </div>)}
    </article>

    function get_calendar_day_class(date: Date) {
        let base = `month-${date.getMonth()}`

        if (time.is_today(date)) base += " is_today"
        if (time.is_past(date)) base += " is_past"

        return base
    }
}

function bg(image: string, color?: string): string {
    if (!color) {
        return `url(/fs/.hidden/images/${image}) no-repeat center / cover`
    } else {
        return `linear-gradient(${color}, ${color}), ${bg(image)}`
    }
}

export function ProjectsWidget() {
    const projects = [
        {
            name: "Blog",
            url: "/project/blog",
        },
        {
            name: "Democracy",
            url: "/project/democracy",
        }
    ]

    return <article class="flex col scroll" hx-trigger="load">
        {projects.map(({ name, url, bg }) =>
            <a href={url} class="pad bb" style={{
                background: bg,
                backgroundColor: "rgba(255, 255, 255, 0.5)",
                color: "black"
            }}>{name}</a>
        )}
    </article>
}

export function AgendaWidget({ date = new Date() }) {
    const start_h = 8
    const end_h = 24

    return <article class="flex row relative">
        <div class="col agenda-col">
            {range(end_h - start_h, start_h).map(hour =>
                <div class="flex row agenda-row">
                    <div class="agenda-time">{hour}</div>
                </div>
            )}
        </div>
        <div class="flex col">
            <div
                class="editor agenda"
                contenteditable="true"
                data-file={`/fs/.hidden/agenda/${time.format_date_file(date)}.md`}
                data-date={time.format_date_file(date)}
            ></div>
        </div>
    </article>
}

function habit_streak(name: string, date = new Date()) {
    return (
        get<number>(`habit.${name}.${time.format_date_file(time.today(date))}`) ??
        get<number>(`habit.${name}.${time.format_date_file(time.yesterday(date))}`) ??
        0
    )
}

function habit_toggle(name: string) {
    return set(
        `habit.${name}.${time.format_date_file(time.today())}`,
        habit_streak(name, time.yesterday()) + 1
    )
}

const click_yoga = cb(() => String(habit_toggle("yoga")))
const click_live = cb(() => String(habit_toggle("live")))

export function HabitWidget() {
    const style = (bg: string, clickable = true) => ({
        background: `url(/fs/.hidden/images/${bg})`,
        backgroundSize: "cover",
        backgroundPosition: "center",
        color: "black",
        padding: "5px",
        textAlign: "center",
        cursor: clickable ? "pointer" : "default",
    } as JSX.CSSProperties)

    return <article>
        <div class="flex row">
            <a
                class="flex"
                style={style("heart.jpg")}
                hx-get={click_yoga}
            >{habit_streak("yoga")}</a>
            <div
                class="flex"
                style={style("garden.png", false)}
                title="Consecutive days completing at least three tasks"
                hx-get="/api/habits/grow"
                hx-trigger="every 60s, tasks-completed from:body"
            >{get_grow_streak()}</div>
            <div
                class="flex"
                style={style("water.png")}
                hx-get={click_live}
            >{habit_streak("live")}</div>
        </div>
    </article>
}
