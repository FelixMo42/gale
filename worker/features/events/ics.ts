import { addDays, daysBetween, instantInZone, weekday, type Day } from "../../../shared/time"

/**
 * A small iCalendar (RFC 5545) reader for event feeds: Luma, Meetup, Eventbrite,
 * Partiful, sports schedules, public Google calendars… It understands what those
 * feeds use: VEVENTs with dates in UTC, a TZID or all day, simple RRULEs, EXDATEs,
 * RECURRENCE-ID overrides and cancelled events. VTIMEZONE blocks are ignored: a
 * TZID is read as an IANA zone name, and anything else falls back to the
 * calendar's X-WR-TIMEZONE or Gale's own zone.
 */

/** A wall-clock moment: `day` plus seconds after midnight in `zone`. */
type Moment = { day: Day; seconds: number; zone: string }

/** One VEVENT as stored in the feed cache (recurrences are expanded when read). */
export type IcsEvent = {
    uid: string
    title: string
    location?: string
    url?: string
    description?: string
    allDay: boolean
    /** For an all-day event, `seconds` is 0 and `zone` is unused. */
    start: Moment
    /** Length in seconds (timed) or in days (all day). */
    length: number
    rrule?: string
    /** Occurrence keys (see `occurrenceKey`) to skip. */
    exdates?: string[]
    /** Set on an override of one occurrence of a recurring event. */
    recurrenceId?: string
}

/** A single occurrence, ready to show. `start`/`end` are ISO instants, or days for all-day events. */
export type Occurrence = { event: IcsEvent; key: string; start: string; end: string; allDay: boolean }

const MAX_TEXT = 2000

/** Unfolds lines and splits each into name, parameters and value. */
function contentLines(text: string) {
    const unfolded = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "")
    const lines: { name: string; params: Record<string, string>; value: string }[] = []
    for (const line of unfolded.split("\n")) {
        if (!line.trim()) continue
        // The value starts at the first colon outside a quoted parameter.
        let quoted = false, colon = -1
        for (let i = 0; i < line.length; i++) {
            if (line[i] === '"') quoted = !quoted
            else if (line[i] === ":" && !quoted) { colon = i; break }
        }
        if (colon < 0) continue
        const [name, ...rawParams] = line.slice(0, colon).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        const params: Record<string, string> = {}
        for (const param of rawParams) {
            const eq = param.indexOf("=")
            if (eq > 0) params[param.slice(0, eq).toUpperCase()] = param.slice(eq + 1).replace(/^"|"$/g, "")
        }
        lines.push({ name: name!.toUpperCase(), params, value: line.slice(colon + 1) })
    }
    return lines
}

function unescapeText(value: string) {
    return value.replace(/\\([\\;,nN])/g, (_, c: string) => c === "n" || c === "N" ? "\n" : c)
}

function validZone(zone: string | undefined): string | undefined {
    if (!zone) return undefined
    try {
        new Intl.DateTimeFormat("en-US", { timeZone: zone })
        return zone
    } catch {
        return undefined
    }
}

/** Reads DTSTART-like values: 20261219, 20261219T190000, 20261219T190000Z. */
function parseMoment(value: string, params: Record<string, string>, fallbackZone: string): { moment: Moment; allDay: boolean } | undefined {
    const match = value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/)
    if (!match) return undefined
    const [, y, m, d, hh, mm, ss, z] = match
    const day = `${y}-${m}-${d}`
    if (hh === undefined || params.VALUE === "DATE") return { moment: { day, seconds: 0, zone: "UTC" }, allDay: true }
    const zone = z ? "UTC" : validZone(params.TZID) ?? fallbackZone
    return { moment: { day, seconds: Number(hh) * 3600 + Number(mm) * 60 + Number(ss ?? 0), zone }, allDay: false }
}

/** ISO 8601 durations like PT1H30M, P1D, P1W. Returns seconds. */
function parseDuration(value: string): number | undefined {
    const match = value.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/)
    if (!match) return undefined
    const [, sign, w, d, h, m, s] = match
    const total = Number(w ?? 0) * 604800 + Number(d ?? 0) * 86400 + Number(h ?? 0) * 3600 + Number(m ?? 0) * 60 + Number(s ?? 0)
    return sign === "-" ? -total : total
}

const toInstant = (moment: Moment) => instantInZone(moment.day, moment.seconds, moment.zone)

/** How an occurrence is named for EXDATE and RECURRENCE-ID: its day (all day) or its UTC instant. */
function occurrenceKey(moment: Moment, allDay: boolean) {
    return allDay ? moment.day : toInstant(moment).toISOString()
}

function firstLink(text: string | undefined) {
    return text?.match(/https?:\/\/[^\s<>"')\]]+/)?.[0]
}

/** Parses an iCalendar file. Throws if it isn't one. */
export function parseIcs(text: string, defaultZone: string): IcsEvent[] {
    const lines = contentLines(text)
    if (lines[0]?.name !== "BEGIN" || lines[0].value.trim().toUpperCase() !== "VCALENDAR") {
        throw new Error("This isn’t an iCalendar feed.")
    }
    const calendarZone = validZone(lines.find(line => line.name === "X-WR-TIMEZONE")?.value.trim()) ?? defaultZone
    const events: IcsEvent[] = []
    let current: Record<string, { params: Record<string, string>; value: string }[]> | undefined
    let depth = 0
    for (const line of lines) {
        if (line.name === "BEGIN") {
            if (current) depth++
            else if (line.value.trim().toUpperCase() === "VEVENT") { current = {}; depth = 0 }
            continue
        }
        if (line.name === "END" && current) {
            if (depth > 0) { depth--; continue }
            const event = toEvent(current, calendarZone)
            if (event) events.push(event)
            current = undefined
            continue
        }
        // Properties of nested blocks (VALARM) don't belong to the event.
        if (current && depth === 0) (current[line.name] ??= []).push({ params: line.params, value: line.value })
    }
    return events
}

function toEvent(props: Record<string, { params: Record<string, string>; value: string }[]>, zone: string): IcsEvent | undefined {
    const one = (name: string) => props[name]?.[0]
    const text = (name: string) => {
        const value = one(name)?.value
        return value === undefined ? undefined : unescapeText(value).trim().slice(0, MAX_TEXT) || undefined
    }
    if (one("STATUS")?.value.trim().toUpperCase() === "CANCELLED") return undefined
    const dtstart = one("DTSTART")
    const start = dtstart && parseMoment(dtstart.value, dtstart.params, zone)
    if (!start) return undefined

    let length: number
    const dtend = one("DTEND")
    const end = dtend && parseMoment(dtend.value, dtend.params, zone)
    const duration = one("DURATION") && parseDuration(one("DURATION")!.value)
    if (start.allDay) {
        length = end ? daysBetween(start.moment.day, end.moment.day) : duration ? Math.round(duration / 86400) : 1
        length = Math.max(1, length)
    } else {
        length = end ? (toInstant(end.moment).getTime() - toInstant(start.moment).getTime()) / 1000 : duration ?? 0
        length = Math.max(0, length)
    }

    const exdates: string[] = []
    for (const exdate of props.EXDATE ?? []) {
        for (const value of exdate.value.split(",")) {
            const parsed = parseMoment(value, exdate.params, start.moment.zone)
            if (parsed) exdates.push(occurrenceKey(parsed.moment, start.allDay))
        }
    }
    const recurrence = one("RECURRENCE-ID")
    const recurrenceMoment = recurrence && parseMoment(recurrence.value, recurrence.params, start.moment.zone)

    const description = text("DESCRIPTION")
    const url = text("URL")
    const event: IcsEvent = {
        uid: one("UID")?.value.trim() || `${start.moment.day}:${text("SUMMARY") ?? ""}`,
        title: text("SUMMARY") ?? "(untitled event)",
        allDay: start.allDay,
        start: start.moment,
        length,
    }
    const location = text("LOCATION")
    const link = url && /^https?:\/\//i.test(url) ? url : firstLink(description) ?? firstLink(location)
    if (location) event.location = location
    if (link) event.url = link
    if (description) event.description = description
    const rrule = one("RRULE")?.value.trim()
    if (rrule && !recurrenceMoment) event.rrule = rrule
    if (exdates.length) event.exdates = exdates
    if (recurrenceMoment) event.recurrenceId = occurrenceKey(recurrenceMoment.moment, start.allDay)
    return event
}

const WEEKDAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]
/** Stop runaway rules (FREQ=DAILY for decades). */
const MAX_STEPS = 5000

type Rule = { freq: string; interval: number; count?: number; until?: string; byDay: { n: number; day: number }[]; byMonthDay: number[] }

function parseRule(value: string, allDay: boolean, zone: string): Rule | undefined {
    const parts = Object.fromEntries(value.split(";").map(part => part.split("=") as [string, string]).map(([k, v]) => [k.toUpperCase(), v ?? ""]))
    const freq = parts.FREQ?.toUpperCase()
    if (!freq || !["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].includes(freq)) return undefined
    const until = parts.UNTIL ? parseMoment(parts.UNTIL, {}, zone) : undefined
    return {
        freq,
        interval: Math.max(1, Number(parts.INTERVAL) || 1),
        count: parts.COUNT ? Math.max(0, Number(parts.COUNT) || 0) : undefined,
        until: !until ? undefined
            : allDay ? until.moment.day
            // A date-only UNTIL on a timed event includes that whole day.
            : until.allDay ? new Date(instantInZone(addDays(until.moment.day, 1), 0, zone).getTime() - 1).toISOString()
            : toInstant(until.moment).toISOString(),
        byDay: (parts.BYDAY ?? "").split(",").filter(Boolean).flatMap(token => {
            const match = token.toUpperCase().match(/^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/)
            return match ? [{ n: Number(match[1] ?? 0), day: WEEKDAYS.indexOf(match[2]!) }] : []
        }),
        byMonthDay: (parts.BYMONTHDAY ?? "").split(",").filter(Boolean).map(Number).filter(n => n && Math.abs(n) <= 31),
    }
}

const monthOf = (day: Day) => day.slice(0, 7)
const daysInMonth = (month: string) => {
    const [y, m] = month.split("-").map(Number) as [number, number]
    return new Date(Date.UTC(y, m, 0)).getUTCDate()
}
const addMonthsTo = (month: string, n: number) => {
    const [y, m] = month.split("-").map(Number) as [number, number]
    const date = new Date(Date.UTC(y, m - 1 + n, 1))
    return date.toISOString().slice(0, 7)
}

/** Days of one month matched by BYDAY (with ordinals like 2TU, -1FR) or BYMONTHDAY. */
function monthDays(month: string, rule: Rule, startDay: Day): Day[] {
    const length = daysInMonth(month)
    const all = Array.from({ length }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`)
    if (rule.byMonthDay.length) {
        return rule.byMonthDay.map(n => n > 0 ? n : length + n + 1).filter(n => n >= 1 && n <= length).sort((a, b) => a - b).map(n => all[n - 1]!)
    }
    if (rule.byDay.length) {
        const days = new Set<Day>()
        for (const { n, day } of rule.byDay) {
            const matching = all.filter(d => weekday(d) === day)
            if (n === 0) matching.forEach(d => days.add(d))
            else {
                const picked = n > 0 ? matching[n - 1] : matching[matching.length + n]
                if (picked) days.add(picked)
            }
        }
        return [...days].sort()
    }
    const date = Number(startDay.slice(8, 10))
    return date <= length ? [all[date - 1]!] : []
}

/** Candidate start days of a rule, in order, from the event's first day. */
function* ruleDays(rule: Rule, startDay: Day): Generator<Day> {
    if (rule.freq === "DAILY") {
        for (let day = startDay; ; day = addDays(day, rule.interval)) yield day
    }
    if (rule.freq === "WEEKLY") {
        const days = rule.byDay.length ? [...new Set(rule.byDay.map(b => b.day))].sort() : [weekday(startDay)]
        for (let monday = addDays(startDay, -weekday(startDay)); ; monday = addDays(monday, 7 * rule.interval)) {
            for (const day of days) yield addDays(monday, day)
        }
    }
    if (rule.freq === "MONTHLY") {
        for (let month = monthOf(startDay); ; month = addMonthsTo(month, rule.interval)) yield* monthDays(month, rule, startDay)
    }
    if (rule.freq === "YEARLY") {
        for (let month = monthOf(startDay); ; month = addMonthsTo(month, 12 * rule.interval)) {
            const date = startDay.slice(8, 10)
            if (Number(date) <= daysInMonth(month)) yield `${month}-${date}`
        }
    }
}

function occurrence(event: IcsEvent, moment: Moment): Occurrence {
    if (event.allDay) {
        return { event, key: moment.day, start: moment.day, end: addDays(moment.day, event.length), allDay: true }
    }
    const start = toInstant(moment)
    return {
        event, key: start.toISOString(), start: start.toISOString(),
        end: new Date(start.getTime() + event.length * 1000).toISOString(), allDay: false,
    }
}

/**
 * Every occurrence of `events` that overlaps [from, to). All-day events overlap by
 * day in `zone`; `from` and `to` are instants.
 */
export function expand(events: IcsEvent[], from: Date, to: Date, zone: string): Occurrence[] {
    const overrides = new Set(events.filter(e => e.recurrenceId).map(e => `${e.uid}\n${e.recurrenceId}`))
    const overlaps = (o: Occurrence) => {
        const start = o.allDay ? instantInZone(o.start, 0, zone) : new Date(o.start)
        const end = o.allDay ? instantInZone(o.end, 0, zone) : new Date(o.end)
        // An event without a length still shows if it starts inside the window.
        return start < to && (end > from || (end.getTime() === start.getTime() && start >= from))
    }
    const result: Occurrence[] = []
    for (const event of events) {
        const rule = event.rrule && parseRule(event.rrule, event.allDay, event.start.zone)
        if (!rule) {
            const single = occurrence(event, event.start)
            if (overlaps(single)) result.push(single)
            continue
        }
        const skip = new Set(event.exdates ?? [])
        let produced = 0
        let steps = 0
        for (const day of ruleDays(rule, event.start.day)) {
            if (++steps > MAX_STEPS) break
            if (day < event.start.day) continue
            const next = occurrence(event, { ...event.start, day })
            if (rule.until && next.key > rule.until) break
            if (rule.count !== undefined && produced >= rule.count) break
            produced++
            // Past the window: nothing later can overlap it.
            if (event.allDay ? instantInZone(next.start, 0, zone) >= to : new Date(next.start) >= to) break
            if (skip.has(next.key) || overrides.has(`${event.uid}\n${next.key}`)) continue
            if (overlaps(next)) result.push(next)
        }
    }
    return result
}
