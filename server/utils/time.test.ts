import { expect, test } from "bun:test"
import { template } from "./misc.ts"
import { format_date_file, get_date_from_request } from "./time.ts"

test.each([
    ["2026-12-10", "December 10th, 2026"],
    ["2027-01-01", "January 1st, 2027"],
    ["2028-02-29", "February 29th, 2028"],
    ["2026-03-08", "March 8th, 2026"],
    ["2026-11-01", "November 1st, 2026"],
])("diary date %s stays on the requested calendar day", (date, title) => {
    expect(template(`diary/${date}.md`)).toBe(`# ${title}\n\n`)
    const requested = get_date_from_request(new Request(`http://localhost/diary/${date}`))
    expect(format_date_file(requested)).toBe(date)
    expect(requested.getHours()).toBe(0)
})
