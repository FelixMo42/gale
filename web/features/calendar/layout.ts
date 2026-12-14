import { addDays, startOfDayInZone, type Day } from "../../../shared/time"
import type { CalendarEvent } from "../../../worker/features/calendar/schema"
import { LOCAL_ZONE } from "../../shell/time"

export function eventRange(event: CalendarEvent, zone = LOCAL_ZONE): [Date, Date] {
    return [
        event.start.dateTime ? new Date(event.start.dateTime) : startOfDayInZone(event.start.date!, zone),
        event.end.dateTime ? new Date(event.end.dateTime) : startOfDayInZone(event.end.date!, zone),
    ]
}

export type Block = { event: CalendarEvent; start: number; end: number; lane: number; lanes: number }

/**
 * Places a day's timed events in minutes since local midnight, clipping events
 * that cross midnight and putting overlapping events side by side in lanes.
 */
export function layoutDay(events: CalendarEvent[], day: Day, zone = LOCAL_ZONE): Block[] {
    const midnight = startOfDayInZone(day, zone), tomorrow = startOfDayInZone(addDays(day, 1), zone)
    const minutes = (date: Date) => Math.round((date.getTime() - midnight.getTime()) / 60000)
    const blocks: Block[] = events.filter(event => event.start.dateTime).flatMap(event => {
        const [from, to] = eventRange(event, zone)
        if (!(from < tomorrow && to > midnight)) return []
        return [{ event, start: from <= midnight ? 0 : minutes(from), end: to >= tomorrow ? 1440 : minutes(to), lane: 0, lanes: 1 }]
    }).sort((a, b) => a.start - b.start || b.end - a.end)

    let group: Block[] = [], ends: number[] = [], groupEnd = -1
    const finish = () => group.forEach(block => { block.lanes = ends.length })
    for (const block of blocks) {
        if (block.start >= groupEnd) { finish(); group = []; ends = []; groupEnd = -1 }
        let lane = ends.findIndex(end => end <= block.start)
        if (lane < 0) lane = ends.length
        ends[lane] = block.end
        block.lane = lane
        group.push(block)
        groupEnd = Math.max(groupEnd, block.end)
    }
    finish()
    return blocks
}
