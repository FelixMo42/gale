import { useQueryClient } from "@tanstack/react-query"
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from "react"
import { daysBetween } from "../../../shared/time"
import type { OrderedTask, TaskRef } from "../../../worker/features/tasks/schema"
import { api, googleConnectUrl } from "../../api/client"
import { localDay } from "../../shell/time"
import { useTasks, useUpdateTasks } from "./hooks"

const refOf = (item: OrderedTask): TaskRef => ({ list: item.list, task: item.task.id })
const keyOf = (item: OrderedTask) => `${item.list}/${item.task.id}`

/**
 * Open Google Tasks in Gale's own order. Click a name to rename it (Enter or
 * click away saves, Escape cancels), click the day count to complete it, drag
 * the day count to reorder, and press Cmd+T (or Cmd+Enter) to add a task.
 * Children (like the inbox) scroll with the tasks, below them.
 */
export function TasksPanel({ children }: { children?: ReactNode }) {
    const [dirty, setDirty] = useState<Set<string>>(new Set())
    const [adding, setAdding] = useState(false)
    const [dragging, setDragging] = useState<string | null>(null)
    const query = useTasks({ paused: dirty.size > 0 || adding || dragging !== null })
    const update = useUpdateTasks()
    const client = useQueryClient()
    const [message, setMessage] = useState<{ key: string; text: string } | null>(null)
    const [drop, setDrop] = useState<{ key: string; before: boolean } | null>(null)
    const data = query.data
    const writable = data?.writable ?? false

    const markDirty = (key: string, isDirty: boolean) => setDirty(current => {
        const next = new Set(current)
        if (isDirty) next.add(key)
        else next.delete(key)
        return next
    })

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.isComposing) return
            if (event.key.toLowerCase() !== "t" && event.key !== "Enter") return
            event.preventDefault()
            event.stopPropagation()
            if (event.repeat || dragging || !writable) return
            setAdding(true)
        }
        document.addEventListener("keydown", onKey, true)
        return () => document.removeEventListener("keydown", onKey, true)
    }, [dragging, writable])

    if (data && !data.connected) {
        return <div className="pad">
            <p>Connect your Google account to see your tasks and inbox.</p>
            <a href={googleConnectUrl(["tasks", "calendar", "gmail"])}>Connect Google</a>
        </div>
    }
    const tasks = data?.tasks ?? []

    async function reorder(from: string, to: string, before: boolean) {
        const moving = tasks.find(item => keyOf(item) === from)
        if (!moving || from === to) return
        const rest = tasks.filter(item => keyOf(item) !== from)
        const index = rest.findIndex(item => keyOf(item) === to) + (before ? 0 : 1)
        const next = [...rest.slice(0, index), moving, ...rest.slice(index)]
        if (next.every((item, i) => item === tasks[i])) return
        update(() => next)
        try {
            await api.tasks.reorder(next.map(refOf))
        } catch (error) {
            update(() => tasks)
            setMessage({ key: from, text: error instanceof Error ? error.message : "Couldn’t save the task order. Try again." })
        }
    }

    const dragProps = (item: OrderedTask) => ({
        onDragOver: (event: DragEvent<HTMLLIElement>) => {
            if (!dragging || dragging === keyOf(item)) return
            event.preventDefault()
            const rect = event.currentTarget.getBoundingClientRect()
            setDrop({ key: keyOf(item), before: event.clientY < rect.top + rect.height / 2 })
        },
        onDrop: (event: DragEvent<HTMLLIElement>) => {
            event.preventDefault()
            if (dragging && drop) reorder(dragging, drop.key, drop.before)
            setDragging(null)
            setDrop(null)
        },
    })

    return <div className="google-tasks flex col">
        <div className="scroll">
            {data?.error && <p className="pad gcal-error" role="status">{data.error}</p>}
            {(tasks.length > 0 || adding) && <section className="task-list"><ul>
                {tasks.map(item => <TaskRow key={keyOf(item)} item={item} writable={writable}
                    message={message?.key === keyOf(item) ? message.text : ""}
                    className={[dragging === keyOf(item) && "task-dragging", drop?.key === keyOf(item) && (drop.before ? "task-drop-before" : "task-drop-after")].filter(Boolean).join(" ")}
                    onDirty={isDirty => markDirty(keyOf(item), isDirty)}
                    onDragStart={() => setDragging(keyOf(item))}
                    onDragEnd={() => { setDragging(null); setDrop(null) }}
                    onCompleted={() => {
                        update(current => current.filter(other => keyOf(other) !== keyOf(item)))
                        client.invalidateQueries({ queryKey: ["habits"] })
                        client.invalidateQueries({ queryKey: ["tasks"] })
                    }}
                    {...dragProps(item)} />)}
                {adding && <NewTaskRow onDone={created => {
                    setAdding(false)
                    if (created) update(current => [...current.filter(other => keyOf(other) !== keyOf(created)), created])
                }} />}
            </ul></section>}
            {children}
        </div>
        <footer className="task-completion-count" aria-live="polite">{data?.completedToday ?? 0} tasks finished today</footer>
    </div>
}

function useAutoSize(value: string) {
    const ref = useRef<HTMLTextAreaElement>(null)
    useLayoutEffect(() => {
        const input = ref.current
        if (!input) return
        input.style.height = "auto"
        input.style.height = `${input.scrollHeight}px`
    }, [value])
    return ref
}

type RowProps = {
    item: OrderedTask; writable: boolean; message: string; className: string
    onDirty(isDirty: boolean): void; onCompleted(): void; onDragStart(): void; onDragEnd(): void
    onDragOver(event: DragEvent<HTMLLIElement>): void; onDrop(event: DragEvent<HTMLLIElement>): void
}

function TaskRow({ item, writable, message, className, onDirty, onCompleted, onDragStart, onDragEnd, onDragOver, onDrop }: RowProps) {
    const { task } = item
    const [saved, setSaved] = useState(task.title)
    const [title, setTitle] = useState(task.title)
    const [status, setStatus] = useState("")
    const [busy, setBusy] = useState(false)
    const input = useAutoSize(title)
    const pending = useRef<Promise<void> | undefined>(undefined)
    const cancelled = useRef(false)

    // Take the server's title when it changes and we have no draft.
    useEffect(() => { if (title === saved) { setTitle(task.title); setSaved(task.title) } }, [task.title]) // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => { onDirty(title !== saved) }, [title, saved]) // eslint-disable-line react-hooks/exhaustive-deps

    async function save() {
        if (!writable || title === saved) return
        const trimmed = title.trim()
        if (!trimmed || trimmed.length > 1024) { setStatus("Enter a task name between 1 and 1024 characters."); return }
        setBusy(true)
        setStatus("")
        try {
            const result = await api.tasks.rename({ list: item.list, task: task.id }, trimmed)
            setSaved(result.title)
            setTitle(result.title)
        } catch (error) {
            setStatus(`${error instanceof Error ? error.message : "Couldn’t save."} Your edit is still here; click the name and leave it to retry.`)
        } finally {
            setBusy(false)
        }
    }

    async function complete() {
        if (busy) return
        await pending.current
        if (title !== saved) { setStatus("Save or cancel your name edit before completing this task."); return }
        setBusy(true)
        setStatus("")
        try {
            await api.tasks.complete({ list: item.list, task: task.id })
            onCompleted()
        } catch (error) {
            setStatus(error instanceof Error ? error.message : "Couldn’t complete the task. Try again.")
            setBusy(false)
        }
    }

    const age = task.updated ? Math.max(0, daysBetween(localDay(new Date(task.updated)), localDay())) : undefined
    return <li className={className} onDragOver={onDragOver} onDrop={onDrop}>
        <textarea ref={input} className="task-title" rows={1} maxLength={1024} aria-label="Task name"
            readOnly={!writable} disabled={busy} value={title}
            onChange={e => setTitle(e.target.value)}
            onBlur={() => {
                if (cancelled.current) { cancelled.current = false; return }
                pending.current = save()
            }}
            onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === "Escape") { e.preventDefault(); cancelled.current = true; setTitle(saved); setStatus(""); e.currentTarget.blur() }
                else if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur() }
            }} />
        <button type="button" className="task-age" disabled={!writable || busy} draggable={writable}
            title="Click to complete; drag to reorder"
            aria-label={`Mark task complete (${age === undefined ? "last modification unknown" : `${age} days since last modification`}); drag to reorder`}
            onClick={complete}
            onDragStart={e => {
                if (title !== saved) { e.preventDefault(); return }
                e.dataTransfer.effectAllowed = "move"
                e.dataTransfer.setData("text/plain", task.id)
                e.dataTransfer.setDragImage(e.currentTarget.closest("li")!, 10, 10)
                onDragStart()
            }}
            onDragEnd={onDragEnd}>{age ?? "—"}</button>
        {(status || message) && <span className="task-save-status" role="status" aria-live="polite">{status || message}</span>}
        {task.due && <time dateTime={task.due.slice(0, 10)}>
            {new Date(task.due).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}
        </time>}
        {task.notes && <p>{task.notes}</p>}
    </li>
}

function NewTaskRow({ onDone }: { onDone(created?: OrderedTask): void }) {
    const [title, setTitle] = useState("")
    const [status, setStatus] = useState("")
    const [busy, setBusy] = useState(false)
    const input = useAutoSize(title)
    const cancelled = useRef(false)
    useEffect(() => {
        input.current?.focus()
        input.current?.scrollIntoView({ block: "nearest" })
    }, []) // eslint-disable-line react-hooks/exhaustive-deps

    async function save() {
        const trimmed = title.trim()
        if (!trimmed) { onDone(); return }
        if (trimmed.length > 1024) { setStatus("Enter a task name between 1 and 1024 characters."); return }
        setBusy(true)
        try {
            onDone(await api.tasks.create(trimmed))
        } catch (error) {
            setStatus(`${error instanceof Error ? error.message : "Couldn’t save."} Your edit is still here; click the name and leave it to retry.`)
            setBusy(false)
        }
    }

    return <li>
        <textarea ref={input} className="task-title" rows={1} maxLength={1024} placeholder="New task" aria-label="Task name"
            disabled={busy} value={title} onChange={e => setTitle(e.target.value)} onBlur={() => { if (!cancelled.current) save() }}
            onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === "Escape") { e.preventDefault(); cancelled.current = true; onDone() }
                else if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur() }
            }} />
        <button type="button" className="task-age" disabled title="Finish naming this task first">0</button>
        {status && <span className="task-save-status" role="status">{status}</span>}
    </li>
}
