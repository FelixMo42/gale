import { useSyncExternalStore } from "react"

/** A tiny History API router: Gale has three kinds of screens, so no library needed. */

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
    listeners.add(listener)
    window.addEventListener("popstate", listener)
    return () => { listeners.delete(listener); window.removeEventListener("popstate", listener) }
}

export function navigate(to: string, { replace = false } = {}) {
    if (replace) history.replaceState(null, "", to)
    else history.pushState(null, "", to)
    listeners.forEach(listener => listener())
    window.scrollTo(0, 0)
}

export function useLocation() {
    const href = useSyncExternalStore(subscribe, () => location.pathname + location.search)
    return new URL(href, location.origin)
}

/** Use for in-app links so they don't reload the page. */
export function onLinkClick(event: React.MouseEvent<HTMLAnchorElement>) {
    const link = event.currentTarget
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || link.target) return
    const url = new URL(link.href)
    if (url.origin !== location.origin || url.pathname.startsWith("/auth/") || url.pathname.startsWith("/files/")) return
    event.preventDefault()
    navigate(url.pathname + url.search)
}
