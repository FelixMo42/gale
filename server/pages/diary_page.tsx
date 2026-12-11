import { param } from "../utils/misc";
import { add_page, page } from "../utils/page";
import { CalendarWidget, HabitWidget } from "../widgets";
import { GoogleCalendarWidget } from "../google_calendar";
import { GoogleTasksWidget } from "../google_tasks";
import * as time from "../utils/time";

add_page("/diary/*", async (req: Request) => {
    const date = time.get_date_from_request(req)
    const week = time.get_start_of_week(date)
    return page("diary", <>
        <aside class="diary-sidebar">
            <CalendarWidget month={param(req, "m")} />
            <GoogleTasksWidget />
            <HabitWidget />
        </aside>
        <main class="diary-week col pad">
            <GoogleCalendarWidget date={week} days={7} diary_date={date} />
        </main>
    </>)
})
