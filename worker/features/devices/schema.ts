import { z } from "zod"

// Shared by the Worker (validation) and the web app (types). Keep it pure: no Worker imports.

/**
 * A linked device is a native app (the Android home screen widgets) that reads
 * Gale with a long-lived bearer token instead of a passkey session, because a
 * widget can't sign in. Tokens are read-only: they open only the summary below.
 */
export const LinkDeviceInput = z.object({
    name: z.string().trim().min(1, "Name the device, like “Pixel”.").max(100, "Use a shorter name."),
})

export type DeviceSummary = { id: string; name: string; createdAt: number; lastUsedAt: number | null }

/** Returned once, when the device is linked. Gale keeps only the token's hash. */
export type LinkedDevice = DeviceSummary & { token: string }

export type SummaryEvent = {
    title: string
    allDay: boolean
    /** ISO instant, or YYYY-MM-DD for all-day events. */
    start: string
    /** ISO instant, or YYYY-MM-DD (exclusive) for all-day events. */
    end: string
    location?: string
}

/**
 * Everything a home screen widget shows, in one small response, so the phone
 * makes one request per refresh. Add fields rather than change them: installed
 * apps keep reading the old ones.
 */
export type TodaySummary = {
    /** Gale's "today", YYYY-MM-DD in `timeZone`. */
    day: string
    timeZone: string
    /** When this was put together (ISO instant). */
    generatedAt: string
    calendar: { connected: boolean; events: SummaryEvent[]; error?: string }
    tasks: { connected: boolean; open: number; items: { title: string; due?: string }[]; error?: string }
    habits: { streaks: Record<string, number>; grow: number; completedToday: number; growGoal: number }
}
