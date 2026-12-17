import { registerSW } from "virtual:pwa-register"

/**
 * Keeps the installed app (the PWA) in step with the Worker. Every pull request
 * deploys, so the server can be newer than the JavaScript the phone has cached:
 * then a layout can name a widget this copy doesn't have yet.
 *
 * A new version is downloaded in the background and switched to (a reload) at a
 * safe moment: when the app goes to the background, or at once when the screen
 * needs it (an unknown widget). Never while `busy` (e.g. recording audio).
 */

let registration: ServiceWorkerRegistration | undefined
let ready = false
let wanted = false
const busy = new Set<string>()
let retries: ReturnType<typeof setInterval> | undefined
let tries = 0
const check = () => void registration?.update().catch(() => {})

const updateSW = "serviceWorker" in navigator ? registerSW({
    immediate: true,
    onRegisteredSW: (_url, reg) => { registration = reg },
    onNeedRefresh: () => {
        ready = true
        if (wanted || document.visibilityState === "hidden") apply()
    },
}) : undefined

function apply() {
    if (!ready || busy.size || !updateSW) return
    ready = false
    void updateSW(true)
}

if (updateSW) {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden") apply()
        // Coming back to the app: look for a newer version.
        else check()
    })
}

/** The screen can't be drawn with this version: fetch the latest and switch as soon as it's safe. */
export function updateNow() {
    wanted = true
    if (ready) return apply()
    check()
    // The new version may still be deploying: keep looking for a few minutes.
    retries ??= setInterval(() => {
        if (ready || ++tries > 10) clearInterval(retries)
        else check()
    }, 20_000)
}


/** Holds off switching versions while `reason` is going on (returns the release). */
export function holdUpdates(reason: string) {
    busy.add(reason)
    return () => {
        busy.delete(reason)
        if (wanted || document.visibilityState === "hidden") apply()
    }
}
