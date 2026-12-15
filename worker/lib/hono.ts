import { zValidator } from "@hono/zod-validator"
import type { ValidationTargets } from "hono"
import type { ZodType } from "zod"
import type { Session } from "../features/auth/service"
import type { Ctx } from "./context"

/**
 * Hono environment for every route: the services context arrives as `c.env.ctx`,
 * and the signed-in session (or null) as `c.var.session`.
 */
export type AppEnv = { Bindings: { ctx: Ctx }; Variables: { session: Session | null } }

/** zod validation that answers `{ error }` with the first problem, like every other Gale error. */
export function validate<T extends ZodType, Target extends keyof ValidationTargets>(target: Target, schema: T) {
    return zValidator(target, schema, (result, c) => {
        if (!result.success) {
            const issue = result.error.issues[0]
            return c.json({ error: issue?.message ?? "Invalid request." }, 400)
        }
    })
}
