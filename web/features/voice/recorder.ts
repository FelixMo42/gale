import { useEffect, useRef, useState } from "react"
import { holdUpdates } from "../../shell/update"

/**
 * Records from the microphone with MediaRecorder. Android Chrome records Opus
 * in WebM; 32 kbps keeps an hour of talking around 15 MB, well under the 25 MB limit.
 */
const TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]
const BITS_PER_SECOND = 32_000
/** Stop by itself well before the upload limit. */
export const MAX_RECORDING_MS = 90 * 60 * 1000

export type Finished = { blob: Blob; recordedAt: number; durationMs: number }
type Phase = { kind: "idle" } | { kind: "starting" } | { kind: "recording"; startedAt: number } | { kind: "error"; message: string }

export function useRecorder(onFinished: (recording: Finished) => void | Promise<void>) {
    const [phase, setPhase] = useState<Phase>({ kind: "idle" })
    const [elapsed, setElapsed] = useState(0)
    const session = useRef<{ recorder: MediaRecorder; stream: MediaStream; wakeLock?: WakeLockSentinel; cancelled: boolean; release(): void } | null>(null)
    const finished = useRef(onFinished)
    finished.current = onFinished

    useEffect(() => {
        if (phase.kind !== "recording") return
        const tick = () => {
            const ms = performance.now() - phase.startedAt
            setElapsed(ms)
            if (ms >= MAX_RECORDING_MS) stop()
        }
        tick()
        const timer = setInterval(tick, 250)
        return () => clearInterval(timer)
    }, [phase])

    // Leaving the page mid-recording keeps what was said.
    useEffect(() => () => stop(), [])

    async function start() {
        if (session.current || phase.kind === "starting") return
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
            setPhase({ kind: "error", message: "This browser can't record audio." })
            return
        }
        setPhase({ kind: "starting" })
        let stream: MediaStream
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } })
        } catch (error) {
            const denied = error instanceof DOMException && error.name === "NotAllowedError"
            setPhase({ kind: "error", message: denied ? "Gale needs microphone access. Allow it in the site settings and try again." : "Couldn't start the microphone." })
            return
        }
        const mimeType = TYPES.find(type => MediaRecorder.isTypeSupported(type))
        const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: BITS_PER_SECOND })
        const chunks: Blob[] = []
        const recordedAt = Date.now()
        const startedAt = performance.now()
        recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
        recorder.onstop = () => {
            const current = session.current
            session.current = null
            stream.getTracks().forEach(track => track.stop())
            void current?.wakeLock?.release().catch(() => {})
            setPhase({ kind: "idle" })
            setElapsed(0)
            if (current?.cancelled || !chunks.length) return current?.release()
            // Updates wait until the recording is safely stored on the phone.
            void Promise.resolve(finished.current({ blob: new Blob(chunks, { type: recorder.mimeType || mimeType || "audio/webm" }), recordedAt, durationMs: performance.now() - startedAt }))
                .catch(() => {}).finally(() => current?.release())
        }
        // Don't let an app update reload the page mid-sentence.
        session.current = { recorder, stream, cancelled: false, release: holdUpdates("recording") }
        // Keep the screen on while talking, so the phone doesn't sleep and cut the recording.
        navigator.wakeLock?.request("screen").then(lock => { if (session.current) session.current.wakeLock = lock; else void lock.release() }).catch(() => {})
        recorder.start(1000)
        setPhase({ kind: "recording", startedAt })
    }

    function stop() {
        const current = session.current
        if (current && current.recorder.state !== "inactive") current.recorder.stop()
    }

    function cancel() {
        if (session.current) session.current.cancelled = true
        stop()
    }

    return { phase, elapsed, start, stop, cancel }
}

export function formatDuration(ms: number) {
    const seconds = Math.floor(ms / 1000)
    const h = Math.floor(seconds / 3600)
    const m = Math.floor(seconds / 60) % 60
    const s = String(seconds % 60).padStart(2, "0")
    return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`
}
