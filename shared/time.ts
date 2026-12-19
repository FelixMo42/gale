/**
 * Date helpers shared by the Worker and the web app.
 *
 * A "day" is a plain `YYYY-MM-DD` string. Day math is done on those strings
 * (in UTC, where every day has 24 hours), and only converted to real instants
 * with an explicit IANA time zone. Never use `Date#getHours()` etc. on the
 * Worker: Workers run in UTC.
 */

export type Day = string

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function isDay(value: string): value is Day {
    if (!DAY.test(value)) return false
    const [y, m, d] = value.split("-").map(Number) as [number, number, number]
    const date = new Date(Date.UTC(y, m - 1, d))
    return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
}

function parts(day: Day) {
    const [y, m, d] = day.split("-").map(Number) as [number, number, number]
    return { y, m, d }
}

function fromUtc(date: Date): Day {
    return date.toISOString().slice(0, 10)
}

export function addDays(day: Day, days: number): Day {
    const { y, m, d } = parts(day)
    return fromUtc(new Date(Date.UTC(y, m - 1, d + days)))
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: Day, b: Day): number {
    const pa = parts(a), pb = parts(b)
    return Math.round((Date.UTC(pb.y, pb.m - 1, pb.d) - Date.UTC(pa.y, pa.m - 1, pa.d)) / 86400000)
}

/** 0 = Monday … 6 = Sunday. */
export function weekday(day: Day): number {
    const { y, m, d } = parts(day)
    return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7
}

export function startOfWeek(day: Day): Day {
    return addDays(day, -weekday(day))
}

export function startOfMonth(day: Day): Day {
    return `${day.slice(0, 7)}-01`
}

export function addMonths(day: Day, months: number): Day {
    const { y, m } = parts(day)
    return fromUtc(new Date(Date.UTC(y, m - 1 + months, 1)))
}

/** The calendar day an instant falls on in `timeZone`. */
export function dayInZone(instant: Date, timeZone: string): Day {
    // en-CA formats as YYYY-MM-DD.
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(instant)
}

function offsetMinutes(instant: Date, timeZone: string): number {
    const values = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
        timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(instant).map(part => [part.type, part.value]))
    const asUtc = Date.UTC(Number(values.year), Number(values.month) - 1, Number(values.day),
        Number(values.hour), Number(values.minute), Number(values.second))
    return Math.round((asUtc - instant.getTime()) / 60000)
}

/** The instant a day starts (local midnight) in `timeZone`. */
export function startOfDayInZone(day: Day, timeZone: string): Date {
    return instantInZone(day, 0, timeZone)
}

/** The instant of a wall-clock time (`seconds` after local midnight) on `day` in `timeZone`. */
export function instantInZone(day: Day, seconds: number, timeZone: string): Date {
    const { y, m, d } = parts(day)
    const guess = Date.UTC(y, m - 1, d) + seconds * 1000
    let instant = guess - offsetMinutes(new Date(guess), timeZone) * 60000
    // Re-check once: the offset can differ on DST transition days.
    instant = guess - offsetMinutes(new Date(instant), timeZone) * 60000
    return new Date(instant)
}

export function dayTitle(day: Day, withYear = true): string {
    const { y, m, d } = parts(day)
    const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" })
    const suffix = d >= 11 && d <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[d % 10] ?? "th"
    return withYear ? `${month} ${d}${suffix}, ${y}` : `${month} ${d}${suffix}`
}
