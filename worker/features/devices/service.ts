import { today, AppError, type Ctx } from "../../lib/context"
import { bytesToBase64url, hashToken } from "../auth/service"
import { getEvents } from "../calendar/service"
import type { CalendarEvent } from "../calendar/schema"
import { getHabits, GROW_GOAL } from "../habits/service"
import { getTasks } from "../tasks/service"
import type { DeviceSummary, LinkedDevice, SummaryEvent, TodaySummary } from "./schema"

/**
 * Linked devices: native apps (Android widgets) that read Gale with a bearer
 * token. A signed-in browser links one at /settings and can unlink it there.
 * Tokens are stored as `device.<sha-256>` in the variables table.
 */

const PREFIX = "device."
const TOKEN_PREFIX = "gale_dev_"
const HOUR = 60 * 60 * 1000
const TASK_LIMIT = 10

export async function linkDevice(ctx: Ctx, name: string): Promise<LinkedDevice> {
    const token = TOKEN_PREFIX + bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)))
    const device: DeviceSummary = {
        id: bytesToBase64url(crypto.getRandomValues(new Uint8Array(9))),
        name: name.trim(),
        createdAt: ctx.now().getTime(),
        lastUsedAt: null,
    }
    ctx.kv.set(PREFIX + await hashToken(token), device)
    return { ...device, token }
}

export function listDevices(ctx: Ctx): DeviceSummary[] {
    return ctx.kv.list<DeviceSummary>(PREFIX).map(row => row.value).sort((a, b) => a.createdAt - b.createdAt)
}

export function unlinkDevice(ctx: Ctx, id: string) {
    const row = ctx.kv.list<DeviceSummary>(PREFIX).find(row => row.value.id === id)
    if (!row) throw new AppError("No such device.", 404)
    ctx.kv.delete(row.name)
}

/** The device a bearer token belongs to, or null. Notes when it was last used, at most hourly. */
export async function findDevice(ctx: Ctx, token: string | undefined): Promise<DeviceSummary | null> {
    if (!token?.startsWith(TOKEN_PREFIX)) return null
    const key = PREFIX + await hashToken(token)
    const device = ctx.kv.get<DeviceSummary>(key)
    if (!device) return null
    const now = ctx.now().getTime()
    if (!device.lastUsedAt || now - device.lastUsedAt > HOUR) ctx.kv.set(key, { ...device, lastUsedAt: now })
    return device
}

function summaryEvent(event: CalendarEvent): SummaryEvent {
    const allDay = !event.start.dateTime
    return {
        title: event.summary?.trim() || "(No title)",
        allDay,
        start: (allDay ? event.start.date : event.start.dateTime) ?? "",
        end: (allDay ? event.end.date : event.end.dateTime) ?? "",
        ...(event.location ? { location: event.location } : {}),
    }
}

/** Today at a glance: calendar, open tasks and habits. Google failures fall back to saved copies. */
export async function todaySummary(ctx: Ctx): Promise<TodaySummary> {
    const day = today(ctx)
    const [calendar, tasks] = await Promise.all([getEvents(ctx, day, 1), getTasks(ctx)])
    const habits = getHabits(ctx, day)
    return {
        day,
        timeZone: ctx.timeZone,
        generatedAt: ctx.now().toISOString(),
        calendar: {
            connected: calendar.connected,
            events: calendar.events.filter(event => event.eventType !== "workingLocation").map(summaryEvent),
            ...(calendar.error ? { error: calendar.error } : {}),
        },
        tasks: {
            connected: tasks.connected,
            open: tasks.tasks.length,
            items: tasks.tasks.slice(0, TASK_LIMIT).map(({ task }) => ({ title: task.title, ...(task.due ? { due: task.due.slice(0, 10) } : {}) })),
            ...(tasks.error ? { error: tasks.error } : {}),
        },
        habits: { streaks: habits.streaks, grow: habits.grow, completedToday: habits.completedToday, growGoal: GROW_GOAL },
    }
}
