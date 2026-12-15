import { useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "../../api/client"

export const calendarKey = (start: string, days: number) => ["calendar", start, days] as const

export function useEvents(start: string, days: number, { paused = false } = {}) {
    return useQuery({
        queryKey: calendarKey(start, days),
        queryFn: () => api.calendar.events(start, days),
        refetchInterval: paused ? false : 60000,
    })
}

/** After an edit, refresh every visible calendar. */
export function useRefreshCalendars() {
    const client = useQueryClient()
    return () => client.invalidateQueries({ queryKey: ["calendar"] })
}
