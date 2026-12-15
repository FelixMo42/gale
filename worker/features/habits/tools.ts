import { z } from "zod"
import { run, type RegisterTools } from "../../lib/mcp"
import { TAPPABLE_HABITS } from "./schema"
import { getHabits, tapHabit } from "./service"

export const habitsTools: RegisterTools = (server, ctx) => {
    server.registerTool("get_habits", {
        description: "Current habit streaks: yoga and live (tapped once a day) and grow (days with 3+ tasks completed).",
        annotations: { readOnlyHint: true },
    }, () => run(() => getHabits(ctx)))

    server.registerTool("record_habit", {
        description: "Mark a habit as done today (only once per day counts).",
        inputSchema: z.object({ name: z.enum(TAPPABLE_HABITS) }),
        annotations: { idempotentHint: true },
    }, ({ name }) => run(() => tapHabit(ctx, name)))
}
