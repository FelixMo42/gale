import { useEffect, useState } from "react"
import { isDay } from "../shared/time"
import { notePathFromUrl } from "./features/journal/paths"
import { navigate, useLocation } from "./shell/router"
import { Screen } from "./shell/Screen"
import { SearchDialog } from "./shell/SearchDialog"
import { localDay } from "./shell/time"

/**
 * Routes:
 *   / or /diary/today → today's diary
 *   /diary/YYYY-MM-DD → diary dashboard for that day (?m=YYYY-MM picks the month grid)
 *   /agenda?date=…   → full-width week
 *   /<anything>      → the note <anything>.md
 */
export function App() {
    const url = useLocation()
    const [searching, setSearching] = useState(false)
    useGlobalKeys(() => setSearching(true))

    const month = url.searchParams.get("m")?.match(/^\d{4}-\d{2}$/)?.[0]
    const today = localDay()
    let screen: React.ReactNode
    const diary = url.pathname.match(/^\/diary\/(\d{4}-\d{2}-\d{2})$/)
    if (url.pathname === "/" || url.pathname === "/diary/today") {
        screen = <Redirect to={`/diary/${today}`} />
    } else if (diary && isDay(diary[1]!)) {
        screen = <Screen screen="diary" day={diary[1]!} month={month} />
    } else if (url.pathname === "/agenda") {
        const date = url.searchParams.get("date")
        screen = <Screen screen="agenda" day={date && isDay(date) ? date : today} />
    } else {
        screen = <Screen key={url.pathname} screen="note" day={today} month={month} notePath={notePathFromUrl(url.pathname)} />
    }
    return <>
        {screen}
        {searching && <SearchDialog onClose={() => setSearching(false)} />}
    </>
}

function Redirect({ to }: { to: string }) {
    useEffect(() => navigate(to, { replace: true }), [to])
    return null
}

/** Cmd+H today's diary, Cmd+P search, Cmd+S add a timestamp heading to the open note. */
function useGlobalKeys(openSearch: () => void) {
    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
            const key = event.key.toLowerCase()
            if (key === "h") { event.preventDefault(); navigate(`/diary/${localDay()}`) }
            else if (key === "p") { event.preventDefault(); openSearch() }
            else if (key === "s") { event.preventDefault(); window.dispatchEvent(new Event("gale:timestamp")) }
        }
        document.addEventListener("keydown", onKey, true)
        return () => document.removeEventListener("keydown", onKey, true)
    }, [openSearch])
}
