import { Hono } from "hono"
import { calendarApi } from "./features/calendar/api"
import { gmailApi } from "./features/gmail/api"
import { habitsApi } from "./features/habits/api"
import { journalApi } from "./features/journal/api"
import { layoutsApi } from "./features/layouts/api"
import { tasksApi } from "./features/tasks/api"
import { AppError, today } from "./lib/context"
import { finishGoogleAuth, googleStatus, startGoogleAuth } from "./lib/google"
import type { AppEnv } from "./lib/hono"

/**
 * The JSON API, versioned. Every client (web app, future apps) uses this.
 * Add a feature: write features/<name>/{schema,service,api}.ts and mount it here.
 */
export const api = new Hono<AppEnv>()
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

export type Api = typeof api

export const app = new Hono<AppEnv>()
    // Browsers send Origin on cross-site writes; refuse those. Native apps and agents send none.
    .use(async (c, next) => {
        const origin = c.req.header("origin")
        if (c.req.method !== "GET" && c.req.method !== "HEAD" && origin && origin !== new URL(c.req.url).origin) {
            return c.json({ error: "Cross-origin request refused." }, 403)
        }
        await next()
        c.header("Cache-Control", "no-store")
    })
    .route("/api/v1", api)
    .get("/auth/google", c => startGoogleAuth(c.env.ctx, c.req.raw))
    .get("/auth/google/callback", c => finishGoogleAuth(c.env.ctx, c.req.raw))
    // Binary files (images etc) kept in R2, e.g. event backgrounds at /files/.hidden/images/sun.png
    .get("/files/*", async c => {
        const key = decodeURIComponent(new URL(c.req.url).pathname.slice("/files/".length))
        const object = key && await c.env.ctx.files?.get(key)
        if (!object) return c.notFound()
        const headers = new Headers()
        object.writeHttpMetadata(headers)
        headers.set("etag", object.httpEtag)
        headers.set("Cache-Control", "private, max-age=3600")
        return new Response(object.body, { headers })
    })
    .notFound(c => c.json({ error: "Not found." }, 404))
    .onError((error, c) => {
        if (error instanceof AppError) return c.json({ error: error.message }, error.status)
        console.error(error)
        return c.json({ error: "Something went wrong. Try again." }, 500)
    })
