import { add_page, page } from "../utils/page.tsx"
import { add_days, format_date_file, get_start_of_week } from "../utils/time.ts"
import { parse_calendar_date } from "../utils/google_calendar.ts"
import { GoogleCalendarWidget } from "../google_calendar.tsx"

add_page("/agenda", (req: Request) => {
    const value = new URL(req.url).searchParams.get("date")
    let date = new Date()
    try { if (value) date = parse_calendar_date(value) } catch { return "Invalid calendar date" }
    const start = get_start_of_week(date)
    const previous_week = `?date=${format_date_file(add_days(start, -7))}`
    const next_week = `?date=${format_date_file(add_days(start, 7))}`
    return page("agenda", <main class="full col pad gap" data-previous-week={previous_week} data-next-week={next_week}>
        <nav class="gcal-navigation">
            <a href={previous_week}>Previous week</a>
            <a href={`/diary/${format_date_file(new Date())}`}>Today</a>
            <a href={next_week}>Next week</a>
        </nav>
        <GoogleCalendarWidget date={start} days={7} />
    </main>)
})
