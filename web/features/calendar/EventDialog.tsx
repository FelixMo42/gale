import { useEffect, useRef, useState, type FormEvent } from "react"
import { addDays } from "../../../shared/time"
import type { CalendarEvent, EventInput, TagsInput } from "../../../worker/features/calendar/schema"
import { api } from "../../api/client"

export type EditorTarget = { event: CalendarEvent | null; day: string; minutes: number }

const pad = (n: number) => String(n).padStart(2, "0")
const localDateTime = (date: Date) =>
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`

type Details = { summary: string; all_day: boolean; start: string; end: string; location: string; description: string }

function initialDetails({ event, day, minutes }: EditorTarget): Details {
    const allDay = Boolean(event?.start.date)
    let start = new Date(`${day}T00:00:00`)
    start.setMinutes(minutes)
    let end = new Date(start.getTime() + 3600000)
    if (event) {
        start = new Date(event.start.dateTime ?? `${event.start.date}T00:00:00`)
        end = new Date(event.end.dateTime ?? `${event.end.date}T00:00:00`)
    }
    return {
        summary: event?.summary ?? "",
        all_day: allDay,
        start: allDay ? event!.start.date! : localDateTime(start),
        // Google's all-day end is exclusive; Gale shows the last day.
        end: allDay ? addDays(event!.end.date!, -1) : localDateTime(end),
        location: event?.location ?? "",
        description: event?.description ?? "",
    }
}

/** Create, edit, tag or delete a calendar event. */
export function EventDialog({ target, onClose, onSaved }: { target: EditorTarget; onClose: () => void; onSaved: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null)
    const { event } = target
    const [id] = useState(() => event?.id ?? crypto.randomUUID().replaceAll("-", ""))
    const [original] = useState(() => initialDetails(target))
    const [details, setDetails] = useState(original)
    const inheritedTags = !event?.tags?.length ? event?.seriesTags?.join(", ") : undefined
    const [tags, setTags] = useState(inheritedTags ?? event?.tags?.join(", ") ?? "")
    const [error, setError] = useState("")
    const [saving, setSaving] = useState(false)
    const readOnlyDetails = event?.eventType === "fromGmail"

    useEffect(() => { dialog.current?.showModal() }, [])

    const set = (changes: Partial<Details>) => setDetails(current => ({ ...current, ...changes }))
    const toggleAllDay = (allDay: boolean) => set({
        all_day: allDay,
        start: allDay ? details.start.slice(0, 10) : `${details.start}T09:00`,
        end: allDay ? details.end.slice(0, 10) : `${details.end}T10:00`,
    })

    async function save(kind: "save" | "series" | "delete") {
        if (saving) return
        setError("")
        const base = { id, etag: event?.etag || undefined }
        const tagList = tags.split(",").map(tag => tag.trim()).filter(Boolean)
        const tagsChanged = kind === "series" || tags !== inheritedTags
        setSaving(true)
        try {
            if (kind === "delete") {
                await api.calendar.remove(id, base.etag)
            } else if (kind === "series" || (event && JSON.stringify(details) === JSON.stringify(original))) {
                if (!tagsChanged) { onClose(); return }
                const input: TagsInput = { ...base, tags_only: true, tags: tagList, ...(kind === "series" ? { whole_series: true as const } : {}) }
                await api.calendar.update(input, kind === "series" ? 50000 : 20000)
            } else {
                const input: EventInput = {
                    ...base, ...details,
                    start: details.all_day ? details.start : new Date(details.start).toISOString(),
                    end: details.all_day ? details.end : new Date(details.end).toISOString(),
                    ...(tagsChanged ? { tags: tagList } : {}),
                }
                await (event ? api.calendar.update(input) : api.calendar.create(input))
            }
            onSaved()
            onClose()
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "Couldn’t save the event. Try again.")
        } finally {
            setSaving(false)
        }
    }

    const submit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault()
        const series = (e.nativeEvent as SubmitEvent).submitter?.hasAttribute("data-series")
        save(series ? "series" : "save")
    }

    return <dialog ref={dialog} className="event-dialog" onClose={onClose} onCancel={e => { if (saving) e.preventDefault() }}>
        <form onSubmit={submit}>
            <h2>{event ? "Edit event" : "New event"}</h2>
            <fieldset disabled={saving}>
                <label>Name<input required maxLength={1024} autoFocus={!readOnlyDetails} disabled={readOnlyDetails}
                    value={details.summary} onChange={e => set({ summary: e.target.value })} /></label>
                <label>Tags (comma-separated)<input placeholder="exercise, outdoors" maxLength={1024} autoFocus={readOnlyDetails}
                    value={tags} onChange={e => setTags(e.target.value)} /></label>
                <label className="checkbox"><input type="checkbox" disabled={readOnlyDetails}
                    checked={details.all_day} onChange={e => toggleAllDay(e.target.checked)} />All day</label>
                <label>Start<input type={details.all_day ? "date" : "datetime-local"} required disabled={readOnlyDetails}
                    value={details.start} onChange={e => set({ start: e.target.value })} /></label>
                <label>End<input type={details.all_day ? "date" : "datetime-local"} required disabled={readOnlyDetails}
                    value={details.end} onChange={e => set({ end: e.target.value })} /></label>
                {details.all_day && <p className="hint">For all-day events, include the last day in the end date.</p>}
                <label>Location<input maxLength={1000} disabled={readOnlyDetails}
                    value={details.location} onChange={e => set({ location: e.target.value })} /></label>
                <label>Notes<textarea maxLength={8000} rows={3} disabled={readOnlyDetails}
                    value={details.description} onChange={e => set({ description: e.target.value })} /></label>
                {event?.recurringEventId && <p className="hint">Saves applies tags to the whole series. Use Save for edits to this occurrence.</p>}
                <p className="form-error" role="alert">{error}</p>
                <div className="form-actions">
                    {event && <button type="button" onClick={() => { if (window.confirm("Delete this calendar event?")) save("delete") }}>Delete</button>}
                    <span className="flex" />
                    <button type="button" onClick={onClose}>Cancel</button>
                    <button type="submit">Save</button>
                    {event?.recurringEventId && <button type="submit" data-series formNoValidate>Saves</button>}
                </div>
            </fieldset>
        </form>
    </dialog>
}
