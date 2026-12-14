import { Hono } from "hono"
import { z } from "zod"
import { validate, type AppEnv } from "../../lib/hono"
import { EventInput, EventPatch, EventsQuery } from "./schema"
import { createEvent, deleteEvent, getEvents, updateEvent } from "./service"

export const calendarApi = new Hono<AppEnv>()
    .get("/events", validate("query", EventsQuery), async c => {
        const { start, days } = c.req.valid("query")
        return c.json(await getEvents(c.env.ctx, start, days))
    })
    .post("/events", validate("json", EventInput), async c => c.json({ event: await createEvent(c.env.ctx, c.req.valid("json")) }))
    .patch("/events", validate("json", EventPatch), async c => c.json({ event: await updateEvent(c.env.ctx, c.req.valid("json")) }))
    .delete("/events/:id", validate("query", z.object({ etag: z.string().optional() })), async c => {
        await deleteEvent(c.env.ctx, c.req.param("id"), c.req.valid("query").etag)
        return c.json({ deleted: true })
    })
