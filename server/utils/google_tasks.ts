import { get, set } from "./api.ts"
import { record_task_completion } from "./grow.ts"

const scope = "https://www.googleapis.com/auth/tasks"
const token_key = "google.tasks.tokens"
const cache_key = "google.tasks.cache"
const order_key = "google.tasks.order"
let tasks_version = 0
let connection_version = 0
type Tokens = { access_token: string; refresh_token?: string; expires_at: number; scope?: string }
export type GoogleTask = { id: string; title: string; status: string; updated?: string; due?: string; notes?: string; deleted?: boolean; hidden?: boolean }
export type GoogleTaskList = { id: string; title: string; tasks: GoogleTask[] }

export function get_cached_tasks(): GoogleTaskList[] {
    return get<GoogleTaskList[]>(cache_key) ?? []
}

export type TaskReference = { list: string; task: string }
function task_key(item: TaskReference) { return JSON.stringify([item.list, item.task]) }

export function get_ordered_tasks(lists: GoogleTaskList[]) {
    const saved = get<TaskReference[]>(order_key) ?? []
    const ranks = new Map(saved.map((item, index) => [task_key(item), index]))
    return lists.flatMap(list => list.tasks.map(task => ({ list: list.id, task })))
        .sort((a, b) => (ranks.get(task_key({ list: a.list, task: a.task.id })) ?? Infinity)
            - (ranks.get(task_key({ list: b.list, task: b.task.id })) ?? Infinity))
}

export async function reorder_tasks_request(req: Request) {
    const headers = { "Cache-Control": "no-store" }
    if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } })
    if (req.headers.get("origin") !== new URL(req.url).origin) return new Response(null, { status: 403, headers })
    let order: TaskReference[]
    try {
        const body = await req.json()
        if (!Array.isArray(body?.order) || !body.order.every((item: TaskReference) => item && typeof item.list === "string" && typeof item.task === "string")) {
            return Response.json({ error: "Invalid task order." }, { status: 400, headers })
        }
        order = body.order
    } catch {
        return Response.json({ error: "Invalid task order." }, { status: 400, headers })
    }
    const known = new Set(get_cached_tasks().flatMap(list => list.tasks.map(task => task_key({ list: list.id, task: task.id }))))
    const keys = order.map(task_key)
    if (keys.length !== known.size || new Set(keys).size !== known.size || keys.some(key => !known.has(key))) {
        return Response.json({ error: "The task list changed. Try dragging again after it refreshes." }, { status: 409, headers })
    }
    set(order_key, order)
    tasks_version++
    return Response.json({ reordered: true }, { headers })
}

function config() {
    return {
        client_id: process.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "",
        redirect_uri: process.env.GOOGLE_REDIRECT_URI ?? "http://localhost:8042/auth/google/callback",
    }
}

export function google_tasks_connected() {
    return Boolean(get<Tokens>(token_key)?.refresh_token)
}

export function google_tasks_writable() {
    return get<Tokens>(token_key)?.scope?.split(" ").includes(scope) ?? false
}

export function google_has_scope(value: string) {
    return get<Tokens>(token_key)?.scope?.split(" ").includes(value) ?? false
}

export function google_connection_version() { return connection_version }

async function exchange(parameters: Record<string, string>): Promise<Tokens> {
    const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({ ...config(), ...parameters }),
        signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error("Google authorization failed. Please reconnect Google Tasks.")
    const result = await response.json() as { access_token: string; refresh_token?: string; expires_in: number; scope?: string }
    return { access_token: result.access_token, refresh_token: result.refresh_token, expires_at: Date.now() + result.expires_in * 1000, scope: result.scope }
}

let refreshing: Promise<Tokens> | undefined
export async function access_token() {
    const tokens = get<Tokens>(token_key)
    if (!tokens?.refresh_token) throw new Error("Connect Google Tasks to see your open tasks.")
    if (tokens.expires_at > Date.now() + 60000) return tokens.access_token
    refreshing ??= exchange({ grant_type: "refresh_token", refresh_token: tokens.refresh_token })
        .then(updated => {
            const saved = { ...updated, refresh_token: updated.refresh_token ?? tokens.refresh_token, scope: updated.scope ?? tokens.scope }
            set(token_key, saved)
            return saved
        }).finally(() => { refreshing = undefined })
    return (await refreshing).access_token
}

export async function fetch_open_tasks(token: string, request: typeof fetch = fetch): Promise<GoogleTaskList[]> {
    async function all_pages<T>(path: string, parameters: Record<string, string> = {}): Promise<T[]> {
        const items: T[] = []
        let next: string | undefined
        do {
            const url = new URL(`https://tasks.googleapis.com/tasks/v1/${path}`)
            url.search = new URLSearchParams({ maxResults: "100", ...parameters, ...(next ? { pageToken: next } : {}) }).toString()
            const response = await request(url, {
                headers: { Authorization: `Bearer ${token}` },
                signal: AbortSignal.timeout(15000),
            })
            if (!response.ok) throw new Error("Unable to load Google Tasks.")
            const page = await response.json() as { items?: T[]; nextPageToken?: string }
            items.push(...(page.items ?? []))
            next = page.nextPageToken
        } while (next)
        return items
    }
    const lists = await all_pages<{ id: string; title: string }>("users/@me/lists")
    return Promise.all(lists.map(async list => ({
        ...list,
        tasks: (await all_pages<GoogleTask>(`lists/${encodeURIComponent(list.id)}/tasks`, {
            showCompleted: "false", showDeleted: "false", showHidden: "false", showAssigned: "true",
        })).filter(task => task.status === "needsAction" && !task.deleted && !task.hidden),
    })))
}

export async function get_open_tasks() {
    const version = tasks_version
    const lists = await fetch_open_tasks(await access_token())
    // A refresh started before an edit or account change must not undo it.
    if (version !== tasks_version) return get_cached_tasks()
    set(cache_key, lists)
    return lists
}

export class TaskEditError extends Error {
    constructor(message: string, public status: number) { super(message) }
}

export async function insert_google_task(token: string, list: string, title: string, request: typeof fetch = fetch) {
    if (!list || !title.trim() || title.length > 1024) throw new TaskEditError("Enter a task name between 1 and 1024 characters.", 400)
    const response = await request(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(list)}/tasks`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim() }),
        signal: AbortSignal.timeout(15000),
    })
    if (response.status === 401 || response.status === 403) throw new TaskEditError("Reconnect Google Tasks to allow editing.", 403)
    if (!response.ok) throw new TaskEditError("Couldn’t create the task. Try again.", 502)
    return await response.json() as GoogleTask
}

export async function create_google_task(title: string) {
    if (!google_tasks_writable()) throw new TaskEditError("Reconnect Google Tasks to allow editing.", 403)
    const token = await access_token()
    let list = get_cached_tasks()[0]
    if (!list) {
        const response = await fetch("https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=1", {
            headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
        })
        if (!response.ok) throw new TaskEditError("Couldn’t load your Google task lists. Try again.", 502)
        const result = await response.json() as { items?: { id: string; title: string }[] }
        const first = result.items?.[0]
        if (!first) throw new TaskEditError("Create a task list in Google Tasks first.", 400)
        list = { ...first, tasks: [] }
    }
    const task = await insert_google_task(token, list.id, title)
    const cached = get_cached_tasks().map(item => item.id === list.id
        ? { ...item, tasks: item.tasks.filter(existing => existing.id !== task.id) } : item)
    const order = get_ordered_tasks(cached).map(item => ({ list: item.list, task: item.task.id }))
    const updated = cached.some(item => item.id === list.id)
        ? cached.map(item => item.id === list.id ? { ...item, tasks: [...item.tasks, task] } : item)
        : [...cached, { ...list, tasks: [task] }]
    tasks_version++
    set(cache_key, updated)
    set(order_key, [...order, { list: list.id, task: task.id }])
    return { list: list.id, task }
}

export async function create_task_request(req: Request, create = create_google_task) {
    const headers = { "Cache-Control": "no-store" }
    if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } })
    if (req.headers.get("origin") !== new URL(req.url).origin) return new Response(null, { status: 403, headers })
    try {
        const body = await req.json()
        if (!body || typeof body.title !== "string" || !body.title.trim() || body.title.length > 1024) {
            return Response.json({ error: "Enter a task name between 1 and 1024 characters." }, { status: 400, headers })
        }
        return Response.json(await create(body.title), { headers })
    } catch (error) {
        const status = error instanceof TaskEditError ? error.status : error instanceof SyntaxError ? 400 : 502
        return Response.json({ error: error instanceof TaskEditError ? error.message : "Couldn’t create the task. Try again." }, { status, headers })
    }
}

export async function patch_task_title(token: string, list: string, task: string, title: string, request: typeof fetch = fetch) {
    if (!list || !task || !title.trim() || title.length > 1024) {
        throw new TaskEditError("Enter a task name between 1 and 1024 characters.", 400)
    }
    return patch_task(token, list, task, { title: title.trim() }, request)
}

async function patch_task(token: string, list: string, task: string, changes: { title?: string; status?: string }, request: typeof fetch) {
    const response = await request(`https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(list)}/tasks/${encodeURIComponent(task)}`, {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(changes),
        signal: AbortSignal.timeout(15000),
    })
    if (response.status === 401 || response.status === 403) throw new TaskEditError("Reconnect Google Tasks to allow editing.", 403)
    if (!response.ok) throw new TaskEditError("Couldn’t update the task. Try again.", 502)
    return await response.json() as GoogleTask
}

export async function patch_task_complete(token: string, list: string, task: string, request: typeof fetch = fetch) {
    if (!list || !task) throw new TaskEditError("Choose a task to complete.", 400)
    return patch_task(token, list, task, { status: "completed" }, request)
}

export async function complete_google_task(list: string, task: string) {
    if (!google_tasks_writable()) throw new TaskEditError("Reconnect Google Tasks to allow editing.", 403)
    await patch_task_complete(await access_token(), list, task)
    record_task_completion(list, task)
    tasks_version++
    set(cache_key, get_cached_tasks().map(cached => cached.id === list ? {
        ...cached, tasks: cached.tasks.filter(item => item.id !== task),
    } : cached))
}

export async function complete_task_request(req: Request, complete = complete_google_task) {
    const headers = { "Cache-Control": "no-store" }
    if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } })
    if (req.headers.get("origin") !== new URL(req.url).origin) return new Response(null, { status: 403, headers })
    try {
        const body = await req.json()
        if (!body || typeof body.list !== "string" || !body.list || typeof body.task !== "string" || !body.task) {
            return Response.json({ error: "Choose a task to complete." }, { status: 400, headers })
        }
        await complete(body.list, body.task)
        return Response.json({ completed: true }, { headers })
    } catch (error) {
        const status = error instanceof TaskEditError ? error.status : error instanceof SyntaxError ? 400 : 502
        return Response.json({ error: error instanceof TaskEditError ? error.message : "Couldn’t complete the task. Try again." }, { status, headers })
    }
}

export async function rename_google_task(list: string, task: string, title: string) {
    if (!google_tasks_writable()) throw new TaskEditError("Reconnect Google Tasks to allow editing.", 403)
    const updated = await patch_task_title(await access_token(), list, task, title)
    tasks_version++
    set(cache_key, get_cached_tasks().map(cached => cached.id === list ? {
        ...cached,
        tasks: cached.tasks.map(item => item.id === task ? { ...item, ...updated } : item),
    } : cached))
    return updated
}

export async function rename_task_request(req: Request, rename = rename_google_task) {
    const headers = { "Cache-Control": "no-store" }
    if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } })
    if (req.headers.get("origin") !== new URL(req.url).origin) return new Response(null, { status: 403, headers })
    try {
        const body = await req.json()
        if (!body || typeof body.list !== "string" || !body.list || typeof body.task !== "string" || !body.task || typeof body.title !== "string" || !body.title.trim() || body.title.length > 1024) {
            return Response.json({ error: "Enter a task name between 1 and 1024 characters." }, { status: 400, headers })
        }
        const updated = await rename(body.list, body.task, body.title)
        return Response.json({ title: updated.title, updated: updated.updated }, { headers })
    } catch (error) {
        const status = error instanceof TaskEditError ? error.status : error instanceof SyntaxError ? 400 : 502
        return Response.json({ error: error instanceof TaskEditError ? error.message : "Couldn’t save the task name. Try again." }, { status, headers })
    }
}

const pending = new Map<string, { expires: number; return_to: string }>()
const cookie_name = "gale_google_state"
function cookie(value: string, max_age: number) {
    return `${cookie_name}=${value}; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=${max_age}${config().redirect_uri.startsWith("https:") ? "; Secure" : ""}`
}

export function connect_google_tasks(req: Request) {
    const credentials = config()
    if (!credentials.client_id || !credentials.client_secret) {
        return new Response("Google Tasks needs setup first. Enable the Google Tasks API in Google Cloud, create a Web application OAuth client, and set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Gale’s .env file. Register http://localhost:8042/auth/google/callback as the redirect URI, then restart Gale. See README.md for details.", { status: 503 })
    }
    for (const [key, value] of pending) if (value.expires < Date.now()) pending.delete(key)
    const state = crypto.randomUUID()
    const target = new URL(req.url).searchParams.get("return_to") ?? "/"
    pending.set(state, { expires: Date.now() + 600000, return_to: target.startsWith("/") && !target.startsWith("//") && !target.includes("\\") ? target : "/" })
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth")
    url.search = new URLSearchParams({
        client_id: credentials.client_id, redirect_uri: credentials.redirect_uri,
        response_type: "code", scope: [scope,
            ...(new URL(req.url).searchParams.has("calendar") ? ["https://www.googleapis.com/auth/calendar.events"] : []),
            ...(new URL(req.url).searchParams.has("gmail") ? ["https://www.googleapis.com/auth/gmail.readonly"] : []),
        ].join(" "),
        access_type: "offline", prompt: "consent", state, include_granted_scopes: "true",
    }).toString()
    return new Response(null, { status: 302, headers: { Location: url.toString(), "Set-Cookie": cookie(state, 600), "Cache-Control": "no-store" } })
}

export async function google_tasks_callback(req: Request) {
    const url = new URL(req.url)
    const state = url.searchParams.get("state") ?? ""
    const browser_state = req.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(`${cookie_name}=`))?.slice(cookie_name.length + 1)
    const saved = pending.get(state)
    if (!saved || saved.expires < Date.now() || browser_state !== state) {
        return new Response("Google connection expired. Please try connecting again.", { status: 400 })
    }
    pending.delete(state)
    const headers = { "Set-Cookie": cookie("", 0), "Cache-Control": "no-store" }
    const code = url.searchParams.get("code")
    if (!code || url.searchParams.has("error")) return new Response("Google Tasks access was not granted. You can try connecting again.", { status: 400, headers })
    try {
        const tokens = await exchange({ grant_type: "authorization_code", code })
        if (!tokens.refresh_token) throw new Error("Missing refresh token")
        set(token_key, tokens)
        connection_version++
        tasks_version++
        set(cache_key, [])
        set("google.calendar.cache", {})
        set("google.gmail.inbox", [])
        return new Response(null, { status: 302, headers: { ...headers, Location: saved.return_to } })
    } catch {
        return new Response("Could not connect Google Tasks. Please try again.", { status: 502, headers })
    }
}
