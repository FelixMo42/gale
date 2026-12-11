import { file } from "bun"
import * as time from "./utils/time.ts"
import { CalendarWidget } from "./widgets.tsx"
import { GoogleTasksWidget, google_tasks_content } from "./google_tasks.tsx"
import { connect_google_tasks, google_tasks_callback, rename_task_request, complete_task_request, reorder_tasks_request, create_task_request } from "./utils/google_tasks.ts"
import { api } from "./utils/api.ts"
import { get_grow_streak } from "./utils/grow.ts"
import { calendar_content } from "./google_calendar.tsx"
import { calendar_event_request, CalendarError } from "./utils/google_calendar.ts"
import { search_results } from "./search.tsx"
import { get_path, open, param, template } from "./utils/misc.ts"
import { html, page, PAGES } from "./utils/page.tsx"

// load in pages
import "./pages/agenda_page.tsx"
import "./pages/diary_page.tsx"

Bun.serve({
    port: 8042,
    routes: {
        ...PAGES,
        "/api/google/calendar/events": calendar_event_request,
        "/api/google/calendar": async (req) => {
            try {
                const response = await html(calendar_content(req))
                response.headers.set("Cache-Control", "no-store")
                return response
            } catch (error) {
                return new Response(error instanceof CalendarError ? error.message : "Couldn’t load Google Calendar.", { status: error instanceof CalendarError ? error.status : 502 })
            }
        },
        "/api/habits/grow": async () => {
            const response = await html(String(get_grow_streak()))
            response.headers.set("Cache-Control", "no-store")
            return response
        },
        "/auth/google": connect_google_tasks,
        "/auth/google/callback": google_tasks_callback,
        "/api/google/tasks/rename": (req) => rename_task_request(req),
        "/api/google/tasks/complete": (req) => complete_task_request(req),
        "/api/google/tasks/reorder": reorder_tasks_request,
        "/api/google/tasks/create": (req) => create_task_request(req),
        "/api/google/tasks": async (req) => {
            const response = await html(google_tasks_content(req))
            response.headers.set("Cache-Control", "no-store")
            return response
        },
        "/": (req) => Response.redirect(`/diary/${time.format_date_file(new Date())}`),
        "/static/*": (req) => new Response(file(get_path(req))),
        "/fs/*": {
            GET: async (req) => {
                const path = get_path(req, "fs/")
                const f = open(path)
                if (!await f.exists())
                    return new Response(template(path))
                return new Response(f)
            },
            POST: async (req) => {
                const f = open(get_path(req, "fs/"))
                f.write(await req.text())
                return new Response("OK")
            }
        },
        "/api/search": (req) => html(search_results(param(req, "q")!))
    },
    async fetch(req) {
        const path = get_path(req) 
        if (path.startsWith("api/"))
            return html(api.get(path.split("/").at(-1)!)!(req))
        return html(page(req.url.split("/").at(-1)!, <>
            <aside>
                <CalendarWidget month={param(req, "m")} />
                <GoogleTasksWidget />
            </aside>
            <main>
                <div
                    class="editor"
                    data-file={`/fs/${get_path(req)}.md`}
                    contenteditable="true"
                ></div>
            </main>
            <aside>
                <article class="flex">
                    <label class="center">Linked Refrences</label>
                </article>
            </aside>
        </>))
    }
})
