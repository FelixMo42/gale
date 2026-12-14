import { zValidator } from "@hono/zod-validator"
import type { ValidationTargets } from "hono"
import type { ZodType } from "zod"
import type { Ctx } from "./context"

/** Hono environment for every route: the services context arrives as `c.env.ctx`. */
export type AppEnv = { Bindings: { ctx: Ctx } }

/** zod validation that answers `{ error }` with the first problem, like every other Gale error. */
export function validate<T extends ZodType, Target extends keyof ValidationTargets>(target: Target, schema: T) {
    return zValidator(target, schema, (result, c) => {
        if (!result.success) {
            const issue = result.error.issues[0]
            return c.json({ error: issue?.message ?? "Invalid request." }, 400)
        }
    })
}
