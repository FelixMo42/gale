import { get_cached_tasks, get_open_tasks, get_ordered_tasks, google_tasks_connected, google_tasks_writable, type GoogleTaskList } from "./utils/google_tasks.ts"
import { days_between } from "./utils/time.ts"
import { get_tasks_completed_today } from "./utils/grow.ts"
import { get_cached_inbox_emails, get_inbox_emails, gmail_connected, type InboxEmail } from "./utils/google_gmail.ts"

export function TaskAge({ updated, now = new Date(), writable = false }: { updated?: string; now?: Date; writable?: boolean }) {
    const days = updated ? Math.max(0, days_between(new Date(updated), now)) : NaN
    return <button type="button" class="task-age" disabled={!writable} draggable={writable ? "true" : "false"} title="Click to complete; drag to reorder" aria-label={`Mark task complete (${Number.isFinite(days) ? `${days} days since last modification` : "last modification unknown"}); drag to reorder`}>{Number.isFinite(days) ? days : "—"}</button>
}

export function GoogleTasksWidget() {
    return <article class="flex col google-tasks" data-writable={google_tasks_writable() ? "true" : "false"}>
        <div class="scroll" hx-get="/api/google/tasks" hx-trigger="load, every 60s, tasks-completed from:body" hx-swap="innerHTML">
            <TaskLists lists={get_cached_tasks()} />
            <InboxRows emails={get_cached_inbox_emails()} />
            <TaskCompletionCount />
        </div>
    </article>
}

function TaskCompletionCount() {
    return <footer class="task-completion-count" aria-live="polite">{get_tasks_completed_today()} tasks finished today</footer>
}

export async function google_tasks_content(req: Request) {
    const referrer = req.headers.get("referer")
    let return_to = "/"
    if (referrer) {
        const url = new URL(referrer)
        if (url.origin === new URL(req.url).origin) return_to = url.pathname + url.search
    }
    const connect = `/auth/google?gmail=1&return_to=${encodeURIComponent(return_to)}`
    if (!google_tasks_connected()) return <div class="pad">
        <p>Connect your Google account to see your tasks and inbox.</p>
        <a href={connect}>Connect Google</a>
    </div>
    let emails = get_cached_inbox_emails()
    if (gmail_connected()) {
        try { emails = await get_inbox_emails() } catch { /* Keep showing the cached inbox. */ }
    }
    const inbox = <InboxSection returnTo={return_to} emails={emails} />
    try {
        const lists = await get_open_tasks()
        const writable = google_tasks_writable()
        return <>
            {!writable && lists.some(list => list.tasks.length > 0) && <p class="pad"><a href={connect}>Enable task editing</a></p>}
            <TaskLists lists={lists} />
            {inbox}
            <TaskCompletionCount />
        </>
    } catch {
        return <><TaskLists lists={get_cached_tasks()} />{inbox}<TaskCompletionCount /></>
    }
}

function InboxSection({ returnTo, emails }: { returnTo: string; emails: InboxEmail[] }) {
    const connect = `/auth/google?gmail=1&return_to=${encodeURIComponent(returnTo)}`
    if (!gmail_connected()) return <section class="task-inbox">
        <p><a href={connect}>Connect Gmail</a> to see recent inbox messages.</p>
    </section>
    return <InboxRows emails={emails} />
}

function InboxRows({ emails }: { emails: InboxEmail[] }) {
    if (!emails.length) return ""
    return <section class="task-list inbox-list"><ul>{emails.map(email => <InboxMessage email={email} />)}</ul></section>
}

function InboxMessage({ email }: { email: InboxEmail }) {
    const days = email.received ? Math.max(0, days_between(new Date(Number(email.received)), new Date())) : NaN
    return <li>
        <a class="task-title inbox-title" href={`https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(email.id)}`} target="_blank" rel="noreferrer">
            {email.subject}
        </a>
        <span class="task-age" title="Days since received">{Number.isFinite(days) ? days : "—"}</span>
    </li>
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
