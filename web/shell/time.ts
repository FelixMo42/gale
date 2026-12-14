import { useEffect, useState } from "react"
import { dayInZone, type Day } from "../../shared/time"

/** The browser's own time zone; the web app shows times where you are. */
export const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

export const localDay = (instant = new Date()): Day => dayInZone(instant, LOCAL_ZONE)

/** Re-renders every minute so "today" and the now-line stay right. */
export function useNow(intervalMs = 60000) {
    const [now, setNow] = useState(() => new Date())
    useEffect(() => {
        const timer = setInterval(() => setNow(new Date()), intervalMs)
        return () => clearInterval(timer)
    }, [intervalMs])
    return now
}
