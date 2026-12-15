import { describe, expect, it } from "vitest"
import { setNow, withCtx } from "../../test/helpers"
import { getHabits, recordTaskCompletion, tapHabit } from "./service"

const complete = (ctx: Parameters<typeof recordTaskCompletion>[0], count: number) => {
    for (let i = 0; i < count; i++) recordTaskCompletion(ctx, { list: "l", task: `t${i}` })
}

describe("habits", () => {
    it("Grow advances at three distinct completions and resets after a missed local day", async () => {
        await withCtx(ctx => {
            // 11pm in Los Angeles on Dec 12 is already Dec 13 in UTC; it must count for Dec 12.
            setNow(ctx, "2026-12-13T07:00:00Z")
            complete(ctx, 2)
            recordTaskCompletion(ctx, { list: "l", task: "t0" }) // duplicate doesn't count
            expect(getHabits(ctx).grow).toBe(0)
            complete(ctx, 3)
            expect(getHabits(ctx).grow).toBe(1)

            setNow(ctx, "2026-12-13T20:00:00Z") // Dec 13: goal still open today
            expect(getHabits(ctx).grow).toBe(1)
            complete(ctx, 3)
            expect(getHabits(ctx).grow).toBe(2)

            setNow(ctx, "2026-12-15T20:00:00Z") // missed Dec 14
            expect(getHabits(ctx).grow).toBe(0)
        })
    })

    it("tapping a habit continues yesterday's streak, once per day", async () => {
        await withCtx(ctx => {
            setNow(ctx, "2026-12-13T20:00:00Z")
            tapHabit(ctx, "yoga")
            setNow(ctx, "2026-12-14T20:00:00Z")
            expect(getHabits(ctx).streaks.yoga).toBe(1)
            tapHabit(ctx, "yoga")
            tapHabit(ctx, "yoga")
            expect(getHabits(ctx).streaks).toEqual({ yoga: 2, live: 0 })
        })
    })
})
