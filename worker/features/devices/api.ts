import { Hono } from "hono"
import { createMiddleware } from "hono/factory"
import { z } from "zod"
import { validate, type AppEnv } from "../../lib/hono"
import { LinkDeviceInput } from "./schema"
import { findDevice, linkDevice, listDevices, todaySummary, unlinkDevice } from "./service"

/** Lets in a signed-in browser, or a linked device with `Authorization: Bearer gale_dev_…`. */
const requireDeviceOrSession = createMiddleware<AppEnv>(async (c, next) => {
    if (c.var.session) return next()
    const token = c.req.header("authorization")?.match(/^Bearer (\S+)$/i)?.[1]
    if (!await findDevice(c.env.ctx, token)) return c.json({ error: "This device isn’t linked to Gale. Link it again at /settings." }, 401)
    await next()
})

/**
 * Mounted at /api/v1/devices. /today is open to device tokens (see the session
 * check in worker/app.ts); everything else needs a signed-in browser.
 */
export const devicesApi = new Hono<AppEnv>()
    .get("/today", requireDeviceOrSession, async c => c.json(await todaySummary(c.env.ctx)))
    .get("/", c => c.json({ devices: listDevices(c.env.ctx) }))
    .post("/", validate("json", LinkDeviceInput), async c => c.json(await linkDevice(c.env.ctx, c.req.valid("json").name)))
    .delete("/:id", validate("param", z.object({ id: z.string().min(1) })), c => {
        unlinkDevice(c.env.ctx, c.req.valid("param").id)
        return c.json({ unlinked: true })
    })
