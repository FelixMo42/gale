import { addDays, type Day } from "../../../shared/time"
import { today, type Ctx } from "../../lib/context"
import { TAPPABLE_HABITS, type HabitName, type HabitsResponse } from "./schema"

export const GROW_GOAL = 3
const completionKey = (day: Day) => `grow.completions.${day}`
const habitKey = (name: HabitName, day: Day) => `habit.${name}.${day}`

export function tasksCompletedOn(ctx: Ctx, day: Day) {
    return ctx.kv.get<string[]>(completionKey(day))?.length ?? 0
}

export function tasksCompletedToday(ctx: Ctx) {
    return tasksCompletedOn(ctx, today(ctx))
}

/** Called when a task is completed in Gale. Counts distinct tasks per local day. */
export function recordTaskCompletion(ctx: Ctx, ref: { list: string; task: string }, day = today(ctx)) {
    const completed = new Set(ctx.kv.get<string[]>(completionKey(day)) ?? [])
    completed.add(JSON.stringify([ref.list, ref.task]))
    ctx.kv.set(completionKey(day), [...completed])
}

/** Today still has time to reach the goal; yesterday must already have met it. */
export function growStreak(ctx: Ctx, day = today(ctx)) {
    const met = (d: Day) => tasksCompletedOn(ctx, d) >= GROW_GOAL
    let cursor = met(day) ? day : addDays(day, -1)
    let streak = 0
    while (met(cursor)) {
        streak++
        cursor = addDays(cursor, -1)
    }
    return streak
}

export function habitStreak(ctx: Ctx, name: HabitName, day = today(ctx)) {
    return ctx.kv.get<number>(habitKey(name, day)) ?? ctx.kv.get<number>(habitKey(name, addDays(day, -1))) ?? 0
}

/** Marks today as done, extending yesterday's streak. Tapping again is a no-op. */
export function tapHabit(ctx: Ctx, name: HabitName, day = today(ctx)) {
    const existing = ctx.kv.get<number>(habitKey(name, day))
    if (existing !== undefined) return existing
    return ctx.kv.set(habitKey(name, day), habitStreak(ctx, name, addDays(day, -1)) + 1)
}

export function getHabits(ctx: Ctx, day = today(ctx)): HabitsResponse {
    return {
        day,
        streaks: Object.fromEntries(TAPPABLE_HABITS.map(name => [name, habitStreak(ctx, name, day)])) as Record<HabitName, number>,
        grow: growStreak(ctx, day),
        completedToday: tasksCompletedOn(ctx, day),
    }
}
