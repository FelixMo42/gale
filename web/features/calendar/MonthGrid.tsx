import { addDays, addMonths, weekday, type Day } from "../../../shared/time"
import { onLinkClick } from "../../shell/router"
import { localDay, useNow } from "../../shell/time"
import type { WidgetProps } from "../../shell/widget"

/** Six-week month grid; each day opens that day's diary. Colors follow the month. */
export function MonthGrid({ day, month }: WidgetProps) {
    const today = localDay(useNow())
    const first: Day = `${month ?? (day ?? today).slice(0, 7)}-01`
    const gridStart = addDays(first, -weekday(first))
    const label = new Date(`${first}T12:00:00Z`).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })
    const monthParam = month ? `?m=${month}` : ""
    const otherMonth = (offset: number) => `?m=${addMonths(first, offset).slice(0, 7)}`

    return <>
        <label>
            <a href={otherMonth(-1)} onClick={onLinkClick} aria-label="Previous month">{"<"}</a>
            <div className="flex">{label}</div>
            <a href={otherMonth(1)} onClick={onLinkClick} aria-label="Next month">{">"}</a>
        </label>
        {[0, 1, 2, 3, 4, 5].map(week => <div className="row" key={week}>
            {[0, 1, 2, 3, 4, 5, 6].map(offset => {
                const date = addDays(gridStart, week * 7 + offset)
                const classes = ["day", `month-${Number(date.slice(5, 7)) - 1}`,
                    date === today && "is_today", date < today && "is_past", date === day && "active"].filter(Boolean).join(" ")
                return <a key={date} className={classes} href={`/diary/${date}${monthParam}`} onClick={onLinkClick}>
                    {Number(date.slice(8, 10))}
                </a>
            })}
        </div>)}
    </>
}
