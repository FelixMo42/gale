import { AppError, bump, version, type Ctx } from "../../lib/context"
import { googleFetch, googleStatus, hasScope } from "../../lib/google"
import { recordTaskCompletion, tasksCompletedToday } from "../habits/service"
import type { GoogleTask, GoogleTaskList, OrderedTask, TaskRef, TasksResponse } from "./schema"

const API = "https://tasks.googleapis.com/tasks/v1"
const CACHE = "google.tasks.cache"
const ORDER = "google.tasks.order"

const key = (item: TaskRef) => JSON.stringify([item.list, item.task])

export function cachedTasks(ctx: Ctx): GoogleTaskList[] {
    return ctx.kv.get<GoogleTaskList[]>(CACHE) ?? []
}

/** Flatten lists into Gale's own saved order (Google's order is not changed). */
export function orderTasks(ctx: Ctx, lists: GoogleTaskList[]): OrderedTask[] {
    const saved = ctx.kv.get<TaskRef[]>(ORDER) ?? []
    const ranks = new Map(saved.map((item, index) => [key(item), index]))
    return lists.flatMap(list => list.tasks.map(task => ({ list: list.id, task })))
        .sort((a, b) => (ranks.get(key({ list: a.list, task: a.task.id })) ?? Infinity)
            - (ranks.get(key({ list: b.list, task: b.task.id })) ?? Infinity))
}

async function allPages<T>(ctx: Ctx, path: string, parameters: Record<string, string> = {}): Promise<T[]> {
    const items: T[] = []
    let next: string | undefined
    do {
        const url = new URL(`${API}/${path}`)
        url.search = new URLSearchParams({ maxResults: "100", ...parameters, ...(next ? { pageToken: next } : {}) }).toString()
        const response = await googleFetch(ctx, url)
        if (!response.ok) throw new AppError("Unable to load Google Tasks.", 502)
        const page = await response.json() as { items?: T[]; nextPageToken?: string }
        items.push(...(page.items ?? []))
        next = page.nextPageToken
    } while (next)
    return items
}

/**
 * Every open task in every list, straight from Google. Lists rarely change, so
 * the tasks of the lists seen last time load alongside the list of lists
 * instead of after it: one round trip to Google instead of two.
 */
export async function fetchOpenTasks(ctx: Ctx): Promise<GoogleTaskList[]> {
    const openTasks = async (id: string) => (await allPages<GoogleTask>(ctx, `lists/${encodeURIComponent(id)}/tasks`, {
        showCompleted: "false", showDeleted: "false", showHidden: "false", showAssigned: "true",
    })).filter(task => task.status === "needsAction" && !task.deleted && !task.hidden)
    const early = new Map(cachedTasks(ctx).map(list => {
        const tasks = openTasks(list.id)
        tasks.catch(() => {}) // Awaited below only if the list still exists.
        return [list.id, tasks]
    }))
    const lists = await allPages<{ id: string; title: string }>(ctx, "users/@me/lists")
    return Promise.all(lists.map(async list => ({ ...list, tasks: await (early.get(list.id) ?? openTasks(list.id)) })))
}

/** Refresh from Google, falling back to the saved copy on failure. */
export async function getTasks(ctx: Ctx): Promise<TasksResponse> {
    const status = { connected: googleStatus(ctx).connected, writable: hasScope(ctx, "tasks") }
    const base = { ...status, completedToday: tasksCompletedToday(ctx) }
    if (!status.connected) return { ...base, tasks: [] }
    const before = version(ctx, "tasks")
    try {
        const lists = await fetchOpenTasks(ctx)
        // A refresh that started before an edit must not undo it.
        if (before === version(ctx, "tasks")) ctx.kv.set(CACHE, lists)
        return { ...base, tasks: orderTasks(ctx, cachedTasks(ctx)) }
    } catch (error) {
        return { ...base, tasks: orderTasks(ctx, cachedTasks(ctx)), error: error instanceof Error ? error.message : "Unable to load Google Tasks." }
    }
}

function requireWritable(ctx: Ctx) {
    if (!hasScope(ctx, "tasks")) throw new AppError("Reconnect Google Tasks to allow editing.", 403)
}

async function patchTask(ctx: Ctx, ref: TaskRef, changes: { title?: string; status?: string }) {
    const response = await googleFetch(ctx, `${API}/lists/${encodeURIComponent(ref.list)}/tasks/${encodeURIComponent(ref.task)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changes),
    })
    if (response.status === 401 || response.status === 403) throw new AppError("Reconnect Google Tasks to allow editing.", 403)
    if (!response.ok) throw new AppError("Couldn’t update the task. Try again.", 502)
    return await response.json() as GoogleTask
}

function updateCachedList(ctx: Ctx, list: string, change: (tasks: GoogleTask[]) => GoogleTask[]) {
    bump(ctx, "tasks")
    ctx.kv.set(CACHE, cachedTasks(ctx).map(cached => cached.id === list ? { ...cached, tasks: change(cached.tasks) } : cached))
}

export async function renameTask(ctx: Ctx, ref: TaskRef, title: string) {
    requireWritable(ctx)
    const updated = await patchTask(ctx, ref, { title: title.trim() })
    updateCachedList(ctx, ref.list, tasks => tasks.map(item => item.id === ref.task ? { ...item, ...updated } : item))
    return updated
}

export async function completeTask(ctx: Ctx, ref: TaskRef) {
    requireWritable(ctx)
    await patchTask(ctx, ref, { status: "completed" })
    recordTaskCompletion(ctx, ref)
    updateCachedList(ctx, ref.list, tasks => tasks.filter(item => item.id !== ref.task))
}

/** Adds a task to the first list and places it at the bottom of Gale's order. */
export async function createTask(ctx: Ctx, title: string): Promise<OrderedTask> {
    requireWritable(ctx)
    let list = cachedTasks(ctx)[0]
    if (!list) {
        const response = await googleFetch(ctx, `${API}/users/@me/lists?maxResults=1`)
        if (!response.ok) throw new AppError("Couldn’t load your Google task lists. Try again.", 502)
        const first = (await response.json() as { items?: { id: string; title: string }[] }).items?.[0]
        if (!first) throw new AppError("Create a task list in Google Tasks first.", 400)
        list = { ...first, tasks: [] }
    }
    const response = await googleFetch(ctx, `${API}/lists/${encodeURIComponent(list.id)}/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim() }),
    })
    if (response.status === 401 || response.status === 403) throw new AppError("Reconnect Google Tasks to allow editing.", 403)
    if (!response.ok) throw new AppError("Couldn’t create the task. Try again.", 502)
    const task = await response.json() as GoogleTask

    const cached = cachedTasks(ctx)
    const order = orderTasks(ctx, cached).map(item => ({ list: item.list, task: item.task.id }))
    bump(ctx, "tasks")
    ctx.kv.set(CACHE, cached.some(item => item.id === list.id)
        ? cached.map(item => item.id === list.id ? { ...item, tasks: [...item.tasks.filter(t => t.id !== task.id), task] } : item)
        : [...cached, { ...list, tasks: [task] }])
    ctx.kv.set(ORDER, [...order, { list: list.id, task: task.id }])
    return { list: list.id, task }
}

/** Saves Gale's own task order. The order must name exactly the known tasks. */
export function reorderTasks(ctx: Ctx, order: TaskRef[]) {
    const known = new Set(cachedTasks(ctx).flatMap(list => list.tasks.map(task => key({ list: list.id, task: task.id }))))
    const keys = order.map(key)
    if (keys.length !== known.size || new Set(keys).size !== known.size || keys.some(k => !known.has(k))) {
        throw new AppError("The task list changed. Try dragging again after it refreshes.", 409)
    }
    ctx.kv.set(ORDER, order)
    bump(ctx, "tasks")
}
