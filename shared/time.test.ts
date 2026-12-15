import { describe, expect, it } from "vitest"
import { addDays, addMonths, dayInZone, daysBetween, dayTitle, isDay, startOfDayInZone, startOfWeek } from "./time"

describe("time", () => {
    it("does day math on plain dates", () => {
        expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
        expect(addDays("2024-03-01", -1)).toBe("2024-02-29")
        expect(daysBetween("2026-12-01", "2026-12-14")).toBe(13)
        expect(startOfWeek("2026-12-14")).toBe("2026-12-14") // Monday
        expect(startOfWeek("2026-12-20")).toBe("2026-12-14") // Sunday
        expect(addMonths("2026-12-14", 1)).toBe("2027-01-01")
        expect(isDay("2026-02-29")).toBe(false)
        expect(dayTitle("2026-12-01")).toBe("December 1st, 2026")
        expect(dayTitle("2026-12-12", false)).toBe("December 12th")
    })

    it("converts between instants and local days, including DST changes", () => {
        expect(dayInZone(new Date("2026-12-15T07:59:00Z"), "America/Los_Angeles")).toBe("2026-12-14")
        expect(startOfDayInZone("2026-12-14", "America/Los_Angeles").toISOString()).toBe("2026-12-14T08:00:00.000Z")
        expect(startOfDayInZone("2026-07-04", "America/Los_Angeles").toISOString()).toBe("2026-07-04T07:00:00.000Z")
        expect(startOfDayInZone("2026-03-08", "America/Los_Angeles").toISOString()).toBe("2026-03-08T08:00:00.000Z")
        expect(startOfDayInZone("2026-11-01", "America/Los_Angeles").toISOString()).toBe("2026-11-01T07:00:00.000Z")
    })
})
