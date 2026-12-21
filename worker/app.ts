import { Hono } from "hono"
import { authApi, loadSession, requireSession } from "./features/auth/api"
import { calendarApi } from "./features/calendar/api"
import { devicesApi } from "./features/devices/api"
import { eventsApi } from "./features/events/api"
import { filesApi } from "./features/files/api"
import { gmailApi } from "./features/gmail/api"
import { habitsApi } from "./features/habits/api"
import { journalApi } from "./features/journal/api"
import { layoutsApi } from "./features/layouts/api"
import { tasksApi } from "./features/tasks/api"
import { AppError, today } from "./lib/context"
import { finishGoogleAuth, googleStatus, startGoogleAuth } from "./lib/google"
import type { AppEnv } from "./lib/hono"
import type { Agent } from "./lib/mcp"
import { serveMcp } from "./mcp"

/** Set by the Worker (worker/index.ts) on /mcp requests whose OAuth token it verified. */
export const AGENT_HEADER = "x-gale-agent"

/**
 * The JSON API, versioned. Every client (web app, future apps) uses this.
 * Add a feature: write features/<name>/{schema,service,api}.ts and mount it here.
 * Everything except /auth needs a signed-in session (see `app` below).
 */
export const api = new Hono<AppEnv>()
    .route("/auth", authApi)
    .get("/status", c => c.json({
        google: googleStatus(c.env.ctx),
        today: today(c.env.ctx),
        timeZone: c.env.ctx.timeZone,
    }))
    .route("/tasks", tasksApi)
    .route("/calendar", calendarApi)
    .route("/gmail", gmailApi)
    .route("/habits", habitsApi)
    .route("/notes", journalApi)
    .route("/layouts", layoutsApi)
    .route("/files", filesApi)
    .route("/devices", devicesApi)
    .route("/events", eventsApi)

export type Api = typeof api

export const app = new Hono<AppEnv>()
    // MCP for agents: the Worker already checked the bearer token and says which agent this is.
    // Bearer tokens aren't sent by browsers on their own, so the cross-site check below doesn't apply.
    .all("/mcp", async c => {
        const agent = c.req.header(AGENT_HEADER)
        if (!agent) return c.json({ error: "Connect with OAuth to use Gale's MCP server." }, 401)
        return serveMcp(c.req.raw, c.env.ctx, JSON.parse(agent) as Agent)
    })
    // Browsers send Origin on cross-site writes; refuse those. Native apps and agents send none.
    .use(async (c, next) => {
        const origin = c.req.header("origin")
        if (c.req.method !== "GET" && c.req.method !== "HEAD" && origin && origin !== new URL(c.req.url).origin) {
            return c.json({ error: "Cross-origin request refused." }, 403)
        }
        await next()
        // API answers are personal and change often. Routes that can be cached (/files) say so themselves.
        if (!c.res.headers.has("Cache-Control")) c.header("Cache-Control", "no-store")
    })
    .use(loadSession)
    // Signed out, only passkey sign-in (and a linked device's summary) works. Google's OAuth return also needs the session cookie,
    // which the browser sends because it is SameSite=Lax and the return is a top-level GET.
    .use("/api/v1/*", async (c, next) => {
        if (c.req.path.startsWith("/api/v1/auth/")) return next()
        // Home screen widgets read this with a device token instead (features/devices/api.ts).
        if (c.req.path === "/api/v1/devices/today") return next()
        return requireSession(c, next)
    })
    .use("/auth/google/*", async (c, next) => c.var.session ? next() : c.redirect("/"))
    .use("/auth/google", async (c, next) => c.var.session ? next() : c.redirect("/"))
    .use("/files/*", requireSession)
    .route("/api/v1", api)
    .get("/auth/google", c => startGoogleAuth(c.env.ctx, c.req.raw))
    .get("/auth/google/callback", c => finishGoogleAuth(c.env.ctx, c.req.raw))
    // Binary files (images etc) kept in R2, e.g. event backgrounds at /files/images/sun.webp
    .get("/files/*", async c => {
        const key = decodeURIComponent(new URL(c.req.url).pathname.slice("/files/".length))
        // With If-None-Match, R2 answers without a body when the browser's copy is current.
        const object = key && await c.env.ctx.files?.get(key, { onlyIf: c.req.raw.headers })
        if (!object) return c.notFound()
        const headers = new Headers()
        object.writeHttpMetadata(headers)
        headers.set("etag", object.httpEtag)
        // Signed-in only, so never in a shared cache. The browser reuses an image for a day without
        // asking, then shows its copy while it checks the etag in the background.
        headers.set("Cache-Control", "private, max-age=86400, stale-while-revalidate=2592000")
        if (!("body" in object)) return new Response(null, { status: 304, headers })
        return new Response(object.body, { headers })
    })
    .notFound(c => c.json({ error: "Not found." }, 404))
    .onError((error, c) => {
        if (error instanceof AppError) return c.json({ error: error.message }, error.status)
        console.error(error)
        return c.json({ error: "Something went wrong. Try again." }, 500)
    })
