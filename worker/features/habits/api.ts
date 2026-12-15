import { Hono } from "hono"
import { z } from "zod"
import { validate, type AppEnv } from "../../lib/hono"
import { HabitName } from "./schema"
import { getHabits, tapHabit } from "./service"

export const habitsApi = new Hono<AppEnv>()
    .get("/", c => c.json(getHabits(c.env.ctx)))
    .post("/:name/tap", validate("param", z.object({ name: HabitName })), c => {
        tapHabit(c.env.ctx, c.req.valid("param").name)
        return c.json(getHabits(c.env.ctx))
    })
