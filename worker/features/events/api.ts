import { Hono } from "hono"
import { z } from "zod"
import { validate, type AppEnv } from "../../lib/hono"
import { AddFeedInput, EventsQuery, UpdateFeedInput } from "./schema"
import { addFeed, feedStatuses, getEvents, removeFeed, updateFeed } from "./service"

const Id = z.object({ id: z.string().min(1).max(40) })

export const eventsApi = new Hono<AppEnv>()
    .get("/", validate("query", EventsQuery), async c => {
        const { from, days, refresh } = c.req.valid("query")
        return c.json(await getEvents(c.env.ctx, { from, days, refresh: refresh === "1" }))
    })
    .get("/feeds", c => c.json({ feeds: feedStatuses(c.env.ctx) }))
    .post("/feeds", validate("json", AddFeedInput), async c => c.json(await addFeed(c.env.ctx, c.req.valid("json"))))
    .patch("/feeds/:id", validate("param", Id), validate("json", UpdateFeedInput), async c =>
        c.json(await updateFeed(c.env.ctx, c.req.valid("param").id, c.req.valid("json"))))
    .delete("/feeds/:id", validate("param", Id), c => c.json(removeFeed(c.env.ctx, c.req.valid("param").id)))
