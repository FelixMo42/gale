(() => {
    let saving = false
    let calendarVersion = 0
    let originalDetails
    let inheritedTagValue
    const dialog = () => document.getElementById("calendar-event-dialog")
    const form = () => document.getElementById("calendar-event-form")
    const field = name => form().elements.namedItem(name)
    const localDateTime = date => {
        const pad = number => String(number).padStart(2, "0")
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
    }
    const dateOnly = date => localDateTime(date).slice(0, 10)
    const clearError = () => { form().querySelector(".gcal-form-error").textContent = "" }
    const eventDetails = () => ({
        summary: field("summary").value,
        all_day: field("all_day").checked,
        start: field("start").value,
        end: field("end").value,
        location: field("location").value,
        description: field("description").value,
    })
    function openEditor(event, day, minutes = 9 * 60) {
        const editor = form()
        editor.reset()
        clearError()
        editor.dataset.mode = event ? "PATCH" : "POST"
        editor.dataset.id = event?.id ?? crypto.randomUUID().replaceAll("-", "")
        editor.dataset.etag = event?.etag ?? ""
        const allDay = Boolean(event?.start.date)
        field("all_day").checked = allDay
        field("start").type = field("end").type = allDay ? "date" : "datetime-local"
        let start = new Date(`${day}T00:00:00`)
        start.setMinutes(minutes)
        let end = new Date(start.getTime() + 60 * 60 * 1000)
        if (event) {
            start = new Date(event.start.dateTime ?? `${event.start.date}T00:00:00`)
            end = new Date(event.end.dateTime ?? `${event.end.date}T00:00:00`)
            if (allDay) end.setDate(end.getDate() - 1)
        }
        field("summary").value = event?.summary ?? ""
        field("start").value = allDay ? dateOnly(start) : localDateTime(start)
        field("end").value = allDay ? dateOnly(end) : localDateTime(end)
        field("location").value = event?.location ?? ""
        field("description").value = event?.description ?? ""
        const details = eventDetails()
        originalDetails = JSON.stringify(details)
        const detailsReadOnly = event?.eventType === "fromGmail"
        for (const name of Object.keys(details)) field(name).disabled = detailsReadOnly
        inheritedTagValue = !event?.tags?.length ? event?.seriesTags?.join(", ") : undefined
        field("tags").value = inheritedTagValue ?? event?.tags?.join(", ") ?? ""
        editor.querySelector(".gcal-date-hint").hidden = !allDay
        editor.querySelector(".gcal-recurring-hint").hidden = !event?.recurringEventId
        editor.querySelector("[data-calendar-save-series]").hidden = !event?.recurringEventId
        editor.querySelector("[data-calendar-delete]").hidden = !event
        document.getElementById("calendar-event-heading").textContent = event ? "Edit event" : "New event"
        dialog().showModal()
        const firstField = field(detailsReadOnly ? "tags" : "summary")
        firstField.focus()
        firstField.select()
    }
    async function saveEvent(method, wholeSeries = false) {
        if (saving || (method !== "DELETE" && !wholeSeries && !form().reportValidity())) return
        clearError()
        const editor = form()
        const controls = [...editor.querySelectorAll("input:not(:disabled), textarea:not(:disabled), button:not(:disabled)")]
        const payload = { id: editor.dataset.id, etag: editor.dataset.etag || undefined }
        if (method !== "DELETE") {
            const details = eventDetails()
            const tagValue = field("tags").value
            if (wholeSeries || tagValue !== inheritedTagValue) {
                payload.tags = tagValue.split(",").map(tag => tag.trim()).filter(Boolean)
            }
            if (wholeSeries || (method === "PATCH" && JSON.stringify(details) === originalDetails)) {
                if (!payload.tags) { dialog().close(); return }
                payload.tags_only = true
                if (wholeSeries) payload.whole_series = true
            } else {
                Object.assign(payload, details, {
                    start: details.all_day ? details.start : new Date(details.start).toISOString(),
                    end: details.all_day ? details.end : new Date(details.end).toISOString(),
                })
            }
        }
        saving = true
        controls.forEach(control => { control.disabled = true })
        try {
            const response = await fetch("/api/google/calendar/events", { method,
                headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload), signal: AbortSignal.timeout(wholeSeries ? 50000 : 20000),
            })
            const result = await response.json()
            if (!response.ok) throw new Error(result.error || "Couldn’t save the event. Try again.")
            calendarVersion++
            dialog().close()
            document.body.dispatchEvent(new Event("calendar-changed", { bubbles: true }))
        } catch (error) {
            editor.querySelector(".gcal-form-error").textContent = error.message
        } finally {
            saving = false
            controls.forEach(control => { control.disabled = false })
        }
    }
    document.addEventListener("click", event => {
        const eventButton = event.target.closest("[data-calendar-event]")
        if (eventButton) {
            const calendarEvent = JSON.parse(eventButton.dataset.calendarEvent)
            const day = eventButton.closest(".gcal-day").querySelector(".gcal-track").dataset.date
            openEditor(calendarEvent, day)
            return
        }
        if (event.target.closest("[data-calendar-cancel]")) { if (!saving) dialog().close(); return }
        if (event.target.closest("[data-calendar-delete]")) {
            if (!saving && window.confirm("Delete this calendar event?")) saveEvent("DELETE")
            return
        }
        const track = event.target.closest(".gcal-track")
        if (track) {
            const minutes = Math.max(0, Math.min(1410, Math.floor((event.clientY - track.getBoundingClientRect().top) / track.offsetHeight * 48) * 30))
            openEditor(null, track.dataset.date, minutes)
        }
    })
    document.addEventListener("keydown", event => {
        if (event.defaultPrevented || event.isComposing || !event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        if (event.target.isContentEditable || event.target.closest?.("input, textarea, select") || document.querySelector("dialog[open]")) return

        const week = document.querySelector("[data-previous-week][data-next-week]")
        if (!week) return
        event.preventDefault()
        window.location.assign(event.key === "ArrowLeft" ? week.dataset.previousWeek : week.dataset.nextWeek)
    })
    document.addEventListener("submit", event => {
        if (event.target.id !== "calendar-event-form") return
        event.preventDefault()
        saveEvent(form().dataset.mode, event.submitter?.hasAttribute("data-calendar-save-series") === true)
    })
    document.addEventListener("change", event => {
        if (event.target !== field("all_day")) return
        const allDay = field("all_day").checked
        for (const name of ["start", "end"]) {
            const old = field(name).value
            field(name).type = allDay ? "date" : "datetime-local"
            field(name).value = allDay ? old.slice(0, 10) : `${old}T${name === "start" ? "09:00" : "10:00"}`
        }
        form().querySelector(".gcal-date-hint").hidden = !allDay
    })
    document.addEventListener("htmx:beforeRequest", event => {
        if (event.detail.elt.closest(".google-calendar")) {
            event.detail.xhr.calendarVersion = calendarVersion
            if (dialog()?.open) event.preventDefault()
        }
    })
    document.addEventListener("htmx:beforeSwap", event => {
        if (event.detail.target.closest(".google-calendar") && (dialog()?.open || event.detail.xhr.calendarVersion !== calendarVersion)) event.preventDefault()
    })
    function updateClock() {
        const now = new Date(), today = dateOnly(now)
        document.querySelectorAll(".gcal-track").forEach(track => {
            let line = track.querySelector(".gcal-now")
            if (track.dataset.date !== today) { line?.remove(); return }
            if (!line) { line = document.createElement("div"); line.className = "gcal-now"; track.append(line) }
            line.style.top = `${(now.getHours() * 60 + now.getMinutes()) / 1440 * 100}%`
        })
    }
    function initialize() {
        document.querySelectorAll(".gcal-content").forEach(content => {
            if (content.dataset.initialized) return
            if (!content.querySelector(".gcal-track")) return
            content.dataset.initialized = "true"
            content.scrollTop = content.scrollHeight
        })
        updateClock()
    }
    window.addEventListener("load", () => {
        dialog().addEventListener("cancel", event => { if (saving) event.preventDefault() })
        initialize()
        setInterval(updateClock, 60000)
    })
    document.addEventListener("htmx:afterSwap", initialize)
})()
