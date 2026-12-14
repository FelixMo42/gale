import { Hono } from "hono"
import { z } from "zod"
import { validate, type AppEnv } from "../../lib/hono"
import { Layout, Screen } from "./schema"
import { getLayout, resetLayout, setLayout } from "./service"

const Params = z.object({ screen: Screen })

export const layoutsApi = new Hono<AppEnv>()
    .get("/:screen", validate("param", Params), c => c.json(getLayout(c.env.ctx, c.req.valid("param").screen)))
    .put("/:screen", validate("param", Params), validate("json", Layout), c =>
        c.json(setLayout(c.env.ctx, c.req.valid("param").screen, c.req.valid("json"))))
    .delete("/:screen", validate("param", Params), c => c.json(resetLayout(c.env.ctx, c.req.valid("param").screen)))
