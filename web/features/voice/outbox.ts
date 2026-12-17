import { useSyncExternalStore } from "react"
import { api, ApiError } from "../../api/client"

/**
 * Recordings waiting to upload, kept in IndexedDB so a note recorded with no
 * signal (or with the app closed mid-upload) isn't lost. Each is sent when the
 * phone is back online and removed once Gale has it.
 */

export type Recording = { id: string; blob: Blob; recordedAt: number; durationMs: number }
export type OutboxState = { waiting: number; uploading: boolean; error: string | null }

const DB_NAME = "gale-voice"
const STORE = "outbox"

function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, 1)
        request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" })
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
}

async function transaction<T>(mode: IDBTransactionMode, use: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open()
    try {
        return await new Promise<T>((resolve, reject) => {
            const request = use(db.transaction(STORE, mode).objectStore(STORE))
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
        })
    } finally {
        db.close()
    }
}

let state: OutboxState = { waiting: 0, uploading: false, error: null }
const listeners = new Set<() => void>()
const set = (next: Partial<OutboxState>) => {
    state = { ...state, ...next }
    listeners.forEach(listener => listener())
}
const uploadedListeners = new Set<() => void>()

/** Saves a recording on this device, then tries to upload it. */
export async function enqueue(recording: Recording) {
    await transaction("readwrite", store => store.put(recording))
    void flush()
}

let flushing: Promise<void> | null = null

/** Uploads everything waiting, oldest first. Stops at the first network problem and tries again later. */
export function flush(): Promise<void> {
    flushing ??= (async () => {
        try {
            const waiting = await transaction<Recording[]>("readonly", store => store.getAll())
            waiting.sort((a, b) => a.recordedAt - b.recordedAt)
            set({ waiting: waiting.length, uploading: waiting.length > 0, error: null })
            for (const recording of waiting) {
                try {
                    await api.voice.upload(recording.blob, { duration_ms: Math.round(recording.durationMs), recorded_at: recording.recordedAt })
                } catch (error) {
                    // Gale refused this file (it will never succeed): drop it rather than block the rest.
                    const refused = error instanceof ApiError && error.status === 400
                    set({ error: refused ? `A recording couldn't be saved: ${error.message}` : "Recording saved on this phone. It will upload when Gale is reachable." })
                    if (!refused) return
                }
                await transaction("readwrite", store => store.delete(recording.id))
                set({ waiting: state.waiting - 1 })
                uploadedListeners.forEach(listener => listener())
            }
        } finally {
            set({ uploading: false })
            flushing = null
        }
    })()
    return flushing
}

/** Called after each upload, so lists can refresh. */
export function onUploaded(listener: () => void) {
    uploadedListeners.add(listener)
    return () => { uploadedListeners.delete(listener) }
}

export function useOutbox(): OutboxState {
    return useSyncExternalStore(listener => {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
    }, () => state)
}

// Send anything left over from last time, and whenever the connection comes back.
if (typeof window !== "undefined" && "indexedDB" in window) {
    window.addEventListener("online", () => void flush())
    void flush().catch(() => {})
}
