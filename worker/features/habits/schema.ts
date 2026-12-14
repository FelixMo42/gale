import { z } from "zod"

/** Habits you tap once a day. Each keeps a streak that continues from yesterday. */
export const TAPPABLE_HABITS = ["yoga", "live"] as const
export const HabitName = z.enum(TAPPABLE_HABITS)
export type HabitName = z.infer<typeof HabitName>

export type HabitsResponse = {
    day: string
    /** Streak per tappable habit, as of `day`. */
    streaks: Record<HabitName, number>
    /** Consecutive days with at least three distinct tasks completed in Gale. */
    grow: number
    completedToday: number
}
