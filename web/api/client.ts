/**
 * Typed client for Gale's JSON API (/api/v1). Response and input types come
 * from the Worker's feature schemas, so a server change shows up here as a
 * type error. Future apps (Electron, Android) use these same endpoints.
 */
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser"
import type { AuthStatus, ConnectedAgent, PasskeySummary } from "../../worker/features/auth/schema"
import type { CalendarEvent, CalendarResponse, EventInput, TagsInput } from "../../worker/features/calendar/schema"
import type { DeviceSummary, LinkedDevice } from "../../worker/features/devices/schema"
import type { AddFeedInput, DismissInput, EventsResponse, FeedStatus, UpdateFeedInput } from "../../worker/features/events/schema"
import type { ImageSummary } from "../../worker/features/files/schema"
import type { InboxResponse } from "../../worker/features/gmail/schema"
import type { HabitName, HabitsResponse } from "../../worker/features/habits/schema"
import type { Backlink, MissingNote, Note, NoteGraph, NoteSummary, Revision, SearchHit } from "../../worker/features/journal/schema"
import type { Layout, Screen } from "../../worker/features/layouts/schema"
import type { GoogleTask, OrderedTask, TaskRef, TasksResponse } from "../../worker/features/tasks/schema"

export class ApiError extends Error {
    constructor(message: string, public status: number) { super(message) }
}

/** Calls the API. A Blob body (an uploaded file) is sent as is; anything else as JSON. */
async function call<T>(method: string, path: string, body?: unknown, timeoutMs = 20000): Promise<T> {
    let response: Response
    const raw = body instanceof Blob
    try {
        response = await fetch(`/api/v1${path}`, {
            method,
            headers: body === undefined ? {} : { "Content-Type": raw ? body.type || "application/octet-stream" : "application/json" },
            body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
        })
    } catch {
        throw new ApiError("Couldn’t reach Gale. Check your connection and try again.", 0)
    }
    const result = await response.json().catch(() => ({})) as T & { error?: string }
    // Signed out (or the session expired): App shows the sign-in screen.
    if (response.status === 401) window.dispatchEvent(new Event("gale:signed-out"))
    if (!response.ok) throw new ApiError(result.error ?? "Something went wrong. Try again.", response.status)
    return result
}

const q = (params: Record<string, string | number | undefined>) =>
    "?" + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()

export type Status = { google: { connected: boolean; tasks: boolean; calendar: boolean; gmail: boolean }; today: string; timeZone: string }

export const api = {
    status: () => call<Status>("GET", "/status"),

    auth: {
        status: () => call<AuthStatus>("GET", "/auth/status"),
        registerOptions: (name: string, setupToken?: string) =>
            call<PublicKeyCredentialCreationOptionsJSON>("POST", "/auth/register/options", { name, setupToken }),
        register: (credential: unknown) => call<{ registered: true }>("POST", "/auth/register", credential),
        loginOptions: () => call<PublicKeyCredentialRequestOptionsJSON>("POST", "/auth/login/options"),
        login: (credential: unknown) => call<{ signedIn: true }>("POST", "/auth/login", credential),
        logout: () => call<{ signedIn: false }>("POST", "/auth/logout"),
        passkeys: () => call<{ passkeys: PasskeySummary[] }>("GET", "/auth/passkeys"),
        removePasskey: (id: string) => call<{ removed: true }>("DELETE", `/auth/passkeys/${encodeURIComponent(id)}`),
    },

    /** Agents connected over MCP (only on https: production and Previews). */
    agents: {
        list: () => call<{ agents: ConnectedAgent[] }>("GET", "/agents"),
        disconnect: (id: string) => call<{ revoked: true }>("DELETE", `/agents/${encodeURIComponent(id)}`),
    },

    /** Native apps (Android home screen widgets) that read Gale with a device token. */
    devices: {
        list: () => call<{ devices: DeviceSummary[] }>("GET", "/devices"),
        link: (name: string) => call<LinkedDevice>("POST", "/devices", { name }),
        unlink: (id: string) => call<{ unlinked: true }>("DELETE", `/devices/${encodeURIComponent(id)}`),
    },

    files: {
        images: (prefix?: string) => call<{ images: ImageSummary[] }>("GET", `/files/images${q({ prefix })}`),
        upload: (name: string, file: Blob) => call<ImageSummary>("PUT", `/files/images${q({ name })}`, file, 120000),
        remove: (name: string) => call<{ deleted: true }>("DELETE", `/files/images${q({ name })}`),
    },

    tasks: {
        list: () => call<TasksResponse>("GET", "/tasks"),
        create: (title: string) => call<OrderedTask>("POST", "/tasks", { title }),
        rename: (ref: TaskRef, title: string) =>
            call<Pick<GoogleTask, "title" | "updated">>("PATCH", `/tasks/${encodeURIComponent(ref.list)}/${encodeURIComponent(ref.task)}`, { title }),
        complete: (ref: TaskRef) =>
            call<{ completed: true }>("POST", `/tasks/${encodeURIComponent(ref.list)}/${encodeURIComponent(ref.task)}/complete`),
        reorder: (order: TaskRef[]) => call<{ reordered: true }>("PUT", "/tasks/order", { order }),
    },

    calendar: {
        events: (start: string, days: number) => call<CalendarResponse>("GET", `/calendar/events${q({ start, days })}`),
        create: (input: EventInput) => call<{ event: CalendarEvent }>("POST", "/calendar/events", input),
        update: (input: EventInput | TagsInput, timeoutMs?: number) => call<{ event: CalendarEvent }>("PATCH", "/calendar/events", input, timeoutMs),
        remove: (id: string, etag?: string) => call<{ deleted: true }>("DELETE", `/calendar/events/${encodeURIComponent(id)}${q({ etag })}`),
    },

    /** Event feeds (iCalendar subscriptions) merged on the events page. */
    events: {
        list: (params: { from?: string; days?: number; refresh?: boolean } = {}) =>
            call<EventsResponse>("GET", `/events${q({ from: params.from, days: params.days, refresh: params.refresh ? "1" : undefined })}`, undefined, 60000),
        feeds: () => call<{ feeds: FeedStatus[] }>("GET", "/events/feeds"),
        addFeed: (input: AddFeedInput) => call<FeedStatus>("POST", "/events/feeds", input, 30000),
        updateFeed: (id: string, input: UpdateFeedInput) => call<FeedStatus>("PATCH", `/events/feeds/${encodeURIComponent(id)}`, input, 30000),
        removeFeed: (id: string) => call<{ removed: true }>("DELETE", `/events/feeds/${encodeURIComponent(id)}`),
        dismiss: (event: DismissInput) => call<{ dismissed: true }>("POST", "/events/dismissed", event),
        restore: (event: DismissInput) => call<{ restored: true }>("POST", "/events/restored", event),
    },

    gmail: { inbox: () => call<InboxResponse>("GET", "/gmail/inbox") },

    habits: {
        get: () => call<HabitsResponse>("GET", "/habits"),
        tap: (name: HabitName) => call<HabitsResponse>("POST", `/habits/${name}/tap`),
    },

    notes: {
        list: (prefix?: string) => call<{ notes: NoteSummary[] }>("GET", `/notes${q({ prefix })}`),
        search: (text: string) => call<{ hits: SearchHit[] }>("GET", `/notes/search${q({ q: text })}`),
        read: (path: string) => call<Note>("GET", `/notes/note${q({ path })}`),
        /** Fails with a 409 if the note already exists. */
        create: (path: string, content: string) =>
            call<Note>("PUT", `/notes/note${q({ path })}`, { content, if_updated_at: 0, source: "web" }),
        /** Saves an edit of `base`. If the note changed meanwhile, the result has both edits merged. */
        write: (path: string, content: string, base: string) =>
            call<Note>("PUT", `/notes/note${q({ path })}`, { content, base_content: base, source: "web" }),
        backlinks: (path: string) => call<{ notes: Backlink[] }>("GET", `/notes/backlinks${q({ path })}`),
        missing: (prefix?: string) => call<{ notes: MissingNote[] }>("GET", `/notes/missing${q({ prefix })}`),
        /** The notes connected to one note, or the whole graph without a path. */
        graph: (path?: string) => call<NoteGraph>("GET", `/notes/graph${q({ path })}`),
        revisions: (path: string) => call<{ revisions: Revision[] }>("GET", `/notes/revisions${q({ path })}`),
        restore: (path: string, id: number) => call<Note>("POST", `/notes/revisions/${id}/restore${q({ path })}`),
    },

    layouts: {
        get: (screen: Screen) => call<Layout>("GET", `/layouts/${screen}`),
        set: (screen: Screen, layout: Layout) => call<Layout>("PUT", `/layouts/${screen}`, layout),
    },
}

/** Where to send the browser to connect (or reconnect) Google with these scopes. */
export function googleConnectUrl(scopes: ("tasks" | "calendar" | "gmail")[], returnTo = location.pathname + location.search) {
    return `/auth/google${q({ scopes: scopes.join(","), return_to: returnTo })}`
}
