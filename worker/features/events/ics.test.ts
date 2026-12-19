import { describe, expect, it } from "vitest"
import { expand, parseIcs } from "./ics"

const LA = "America/Los_Angeles"
const ics = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "X-WR-CALNAME:Test", ...events, "END:VCALENDAR"].join("\r\n")
const vevent = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n")
const window = (from: string, to: string) => [new Date(from), new Date(to)] as const

describe("iCalendar feeds", () => {
    it("reads UTC, zoned, floating and all-day times, folded lines and escapes", () => {
        const events = parseIcs(ics(
            vevent("UID:a", "SUMMARY:Rooftop\\, jazz \\; tacos", "DTSTART:20261220T030000Z", "DTEND:20261220T050000Z",
                "DESCRIPTION:Line one\\nRSVP at https://lu.ma/abc", "LOCATION:Somewhere"),
            vevent("UID:b", "SUMMARY:Climbing meetup that has a very long na", " me", "DTSTART;TZID=America/New_York:20261221T100000", "DURATION:PT90M"),
            vevent("UID:c", "SUMMARY:Floating", "DTSTART:20261222T090000"),
            vevent("UID:d", "SUMMARY:Festival", "DTSTART;VALUE=DATE:20261224", "DTEND;VALUE=DATE:20261227",
                "BEGIN:VALARM", "DESCRIPTION:Reminder", "END:VALARM"),
            vevent("UID:e", "SUMMARY:Called off", "STATUS:CANCELLED", "DTSTART:20261223T030000Z"),
        ), LA)
        expect(events.map(e => e.title)).toEqual(["Rooftop, jazz ; tacos", "Climbing meetup that has a very long name", "Floating", "Festival"])
        expect(events[0]).toMatchObject({ url: "https://lu.ma/abc", description: "Line one\nRSVP at https://lu.ma/abc", location: "Somewhere" })
        expect(events[3]).toMatchObject({ allDay: true, length: 3 })
        expect(events[3]!.description).toBeUndefined()

        const [from, to] = window("2026-12-19T08:00:00Z", "2027-01-01T08:00:00Z")
        const found = expand(events, from, to, LA)
        expect(found.map(o => [o.start, o.end])).toEqual([
            ["2026-12-20T03:00:00.000Z", "2026-12-20T05:00:00.000Z"],
            ["2026-12-21T15:00:00.000Z", "2026-12-21T16:30:00.000Z"],
            ["2026-12-22T17:00:00.000Z", "2026-12-22T17:00:00.000Z"], // floating times are Gale's zone
            ["2026-12-24", "2026-12-27"],
        ])
    })

    it("refuses things that aren't calendars", () => {
        expect(() => parseIcs("<!doctype html><html></html>", LA)).toThrow()
    })

    it("expands weekly repeats with EXDATE, overrides and UNTIL, across a DST change", () => {
        const events = parseIcs(ics(
            vevent("UID:run", "SUMMARY:Run club", "DTSTART;TZID=America/Los_Angeles:20261021T183000", "DTEND;TZID=America/Los_Angeles:20261021T193000",
                "RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20261119T235959Z", "EXDATE;TZID=America/Los_Angeles:20261104T183000"),
            vevent("UID:run", "SUMMARY:Run club (track)", "RECURRENCE-ID;TZID=America/Los_Angeles:20261111T183000",
                "DTSTART;TZID=America/Los_Angeles:20261111T190000", "DTEND;TZID=America/Los_Angeles:20261111T200000"),
        ), LA)
        const [from, to] = window("2026-10-01T07:00:00Z", "2026-12-31T08:00:00Z")
        const found = expand(events, from, to, LA)
        expect(found.map(o => `${o.event.title} ${o.start}`).sort()).toEqual([
            "Run club (track) 2026-11-12T03:00:00.000Z",
            "Run club 2026-10-22T01:30:00.000Z", // PDT
            "Run club 2026-10-29T01:30:00.000Z",
            "Run club 2026-11-19T02:30:00.000Z", // PST: still 6:30 pm
        ])
    })

    it("expands monthly ordinal weekdays, daily counts and yearly dates, only inside the window", () => {
        const events = parseIcs(ics(
            vevent("UID:m", "SUMMARY:Second Tuesday", "DTSTART:20260113T020000Z", "RRULE:FREQ=MONTHLY;BYDAY=2TU"),
            vevent("UID:d", "SUMMARY:Daily x3", "DTSTART;VALUE=DATE:20261220", "RRULE:FREQ=DAILY;COUNT=3"),
            vevent("UID:y", "SUMMARY:Birthday", "DTSTART;VALUE=DATE:20200105", "RRULE:FREQ=YEARLY"),
        ), LA)
        const [from, to] = window("2026-12-01T08:00:00Z", "2027-02-01T08:00:00Z")
        const found = expand(events, from, to, LA).map(o => `${o.event.title} ${o.start}`).sort()
        expect(found).toEqual([
            "Birthday 2027-01-05",
            "Daily x3 2026-12-20",
            "Daily x3 2026-12-21",
            "Daily x3 2026-12-22",
            "Second Tuesday 2026-12-08T02:00:00.000Z",
            "Second Tuesday 2027-01-12T02:00:00.000Z",
        ])
    })
})
