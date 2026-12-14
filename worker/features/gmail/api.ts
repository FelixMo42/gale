import { Hono } from "hono"
import type { AppEnv } from "../../lib/hono"
import { getInbox } from "./service"

export const gmailApi = new Hono<AppEnv>()
    .get("/inbox", async c => c.json(await getInbox(c.env.ctx)))
