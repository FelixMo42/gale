import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { NOTES_FOLDER } from "../shared/links"
import { isDay } from "../shared/time"
import { api } from "./api/client"
import { SignIn } from "./features/auth/SignIn"
import { notePathFromUrl } from "./features/journal/paths"
import { navigate, useLocation } from "./shell/router"
import { Screen } from "./shell/Screen"
import { SearchDialog } from "./shell/SearchDialog"
import { localDay } from "./shell/time"

/**
 * Routes:
 *   / or /diary/today → today's diary
 *   /diary/YYYY-MM-DD → diary dashboard for that day (?m=YYYY-MM picks the month grid)
 *   /settings        → passkeys, connected agents, images, sign out
 *   /events          → upcoming events from every event feed
 *   /?next=/authorize?… → back to an agent's connection request after sign-in
 *   /graph           → the notes in notes/ and the links between them
 *   /<anything>      → the note <anything>.md (under /notes/, with the note map and link lists)
 */
export function App() {
    const auth = useAuth()
    if (!auth) return null
    if (!auth.signedIn) return <SignIn status={auth} />
    const next = afterSignIn()
    if (next) {
        // An agent's connection request (/authorize) is served by the Worker, not this app.
        window.location.replace(next)
        return null
    }
    return <Gale />
}

/** Where sign-in should continue: /authorize sends a signed-out browser to /?next=/authorize?…. */
function afterSignIn() {
    const next = new URLSearchParams(window.location.search).get("next")
    return next?.startsWith("/authorize?") ? next : null
}

/**
 * Sign-in state. Any API call answering 401 refreshes it, which swaps Gale for the sign-in screen.
 * The saved copy (see main.tsx) lets the dashboard start loading at once; it is checked again on every page load.
 */
function useAuth() {
    const client = useQueryClient()
    const { data } = useQuery({ queryKey: ["auth"], queryFn: api.auth.status, refetchOnWindowFocus: false })
    // Signed out: forget the data saved on this device.
    const signedOut = data?.signedIn === false
    useEffect(() => {
        if (signedOut) client.removeQueries({ predicate: query => query.queryKey[0] !== "auth" })
    }, [client, signedOut])
    useEffect(() => {
        const onSignedOut = () => void client.invalidateQueries({ queryKey: ["auth"] })
        window.addEventListener("gale:signed-out", onSignedOut)
        return () => window.removeEventListener("gale:signed-out", onSignedOut)
    }, [client])
    return data
}

function Gale() {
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
    } else if (url.pathname === "/events") {
        screen = <Screen screen="events" day={today} />
    } else if (url.pathname === "/graph") {
        screen = <Screen screen="graph" day={today} />
    } else if (url.pathname === "/settings") {
        screen = <Screen screen="settings" day={today} />
    } else {
        const notePath = notePathFromUrl(url.pathname)
        const kind = notePath.startsWith(NOTES_FOLDER) ? "notes" : "note"
        screen = <Screen key={url.pathname} screen={kind} day={today} month={month} notePath={notePath} />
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
