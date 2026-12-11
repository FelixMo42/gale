import { get_cached_tasks, get_open_tasks, get_ordered_tasks, google_tasks_connected, google_tasks_writable, type GoogleTaskList } from "./utils/google_tasks.ts"
import { days_between } from "./utils/time.ts"

export function TaskAge({ updated, now = new Date(), writable = false }: { updated?: string; now?: Date; writable?: boolean }) {
    const days = updated ? Math.max(0, days_between(new Date(updated), now)) : NaN
    return <button type="button" class="task-age" disabled={!writable} draggable={writable ? "true" : "false"} title="Click to complete; drag to reorder" aria-label={`Mark task complete (${Number.isFinite(days) ? `${days} days since last modification` : "last modification unknown"}); drag to reorder`}>{Number.isFinite(days) ? days : "—"}</button>
}

export function GoogleTasksWidget() {
    return <article class="flex col google-tasks" data-writable={google_tasks_writable() ? "true" : "false"}>
        <div class="scroll" hx-get="/api/google/tasks" hx-trigger="load, every 60s" hx-swap="innerHTML">
            <TaskLists lists={get_cached_tasks()} />
        </div>
    </article>
}

export async function google_tasks_content(req: Request) {
    const referrer = req.headers.get("referer")
    let return_to = "/"
    if (referrer) {
        const url = new URL(referrer)
        if (url.origin === new URL(req.url).origin) return_to = url.pathname + url.search
    }
    const connect = `/auth/google?return_to=${encodeURIComponent(return_to)}`
    if (!google_tasks_connected()) return <div class="pad">
        <p>Connect your Google account to see your open tasks.</p>
        <a href={connect}>Connect Google Tasks</a>
    </div>
    try {
        const lists = await get_open_tasks()
        const writable = google_tasks_writable()
        return <>
            {!writable && lists.some(list => list.tasks.length > 0) && <p class="pad"><a href={connect}>Enable task editing</a></p>}
            <TaskLists lists={lists} />
        </>
    } catch {
        return <TaskLists lists={get_cached_tasks()} />
    }
}

export function TaskLists({ lists }: { lists: GoogleTaskList[] }) {
    const writable = google_tasks_writable()
    const ordered = get_ordered_tasks(lists)
    if (!ordered.length) return ""
    return <section class="task-list">
            <ul>{ordered.map(({ list, task }) => <li>
                <textarea class="task-title" rows={1} maxlength={1024} aria-label="Task name" readonly={!writable}
                    data-list={list} data-task={task.id} data-saved-title={task.title} safe>{task.title}</textarea>
                <TaskAge updated={task.updated} writable={writable} />
                <span class="task-save-status" role="status" aria-live="polite"></span>
                {task.due && <time datetime={task.due.slice(0, 10)}>{new Date(task.due).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}</time>}
                {task.notes && <p safe>{task.notes}</p>}
            </li>)}</ul>
        </section>
}
