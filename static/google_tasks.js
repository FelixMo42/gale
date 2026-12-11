(() => {
    const selector = ".google-tasks .task-title"
    const pendingSaves = new WeakMap()
    let taskVersion = 0
    let dragging = null
    let reordering = false
    let suppressClickUntil = 0
    const isTitle = element => element instanceof HTMLTextAreaElement && element.matches(selector)
    const resize = input => {
        input.style.height = "auto"
        input.style.height = `${input.scrollHeight}px`
    }
    const resizeAll = () => document.querySelectorAll(selector).forEach(resize)
    window.addEventListener("load", resizeAll)
    window.addEventListener("resize", resizeAll)
    document.addEventListener("htmx:afterSwap", resizeAll)

    // Keep polling from replacing a draft, a pending save, or an error to retry.
    const hasDraft = panel => Boolean(dragging) || reordering || [...panel.querySelectorAll(".task-title")].some(input =>
        input === document.activeElement || input.disabled || input.dataset.newTask === "true" || input.value !== input.dataset.savedTitle)
    document.addEventListener("htmx:beforeRequest", event => {
        const panel = event.detail.elt
        if (panel.closest(".google-tasks")) {
            event.detail.xhr.taskVersion = taskVersion
            if (hasDraft(panel)) event.preventDefault()
        }
    })
    document.addEventListener("htmx:beforeSwap", event => {
        const panel = event.detail.target
        if (panel.closest(".google-tasks") && (hasDraft(panel) || event.detail.xhr.taskVersion !== taskVersion)) event.preventDefault()
    })
    document.addEventListener("input", event => {
        if (isTitle(event.target)) resize(event.target)
    })
    document.addEventListener("keydown", event => {
        if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && !event.isComposing && (event.key.toLowerCase() === "t" || event.key === "Enter")) {
            const panel = document.querySelector(".google-tasks")
            if (!panel) return
            event.preventDefault()
            event.stopPropagation()
            if (event.repeat || dragging || reordering) return
            addTask(panel)
            return
        }
        const input = event.target
        if (!isTitle(input) || event.isComposing) return
        if (event.key === "Escape") {
            event.preventDefault()
            if (input.dataset.newTask === "true" && !input.disabled) {
                removeTaskRow(input.closest("li"))
                return
            }
            input.value = input.dataset.savedTitle
            input.parentElement.querySelector(".task-save-status").textContent = ""
            resize(input)
            input.blur()
        } else if (event.key === "Enter") {
            event.preventDefault()
            input.blur()
        }
    }, true)
    async function saveTitle(input) {
        if (!isTitle(input) || !input.isConnected || input.readOnly || input.disabled) return
        const isNew = input.dataset.newTask === "true"
        if (!isNew && input.value === input.dataset.savedTitle) return
        const status = input.parentElement.querySelector(".task-save-status")
        const title = input.value.trim()
        if (isNew && !title) {
            removeTaskRow(input.closest("li"))
            return
        }
        if (!title || title.length > 1024) {
            status.textContent = "Enter a task name between 1 and 1024 characters."
            return
        }
        input.disabled = true
        status.textContent = ""
        try {
            const response = await fetch(isNew ? "/api/google/tasks/create" : "/api/google/tasks/rename", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(isNew ? { title } : { list: input.dataset.list, task: input.dataset.task, title }),
                signal: AbortSignal.timeout(20000),
            })
            const result = await response.json()
            if (!response.ok) throw new Error(result.error || "Couldn’t save. Edit the name to retry.")
            taskVersion++
            const saved = isNew ? result.task : result
            if (isNew) {
                input.dataset.list = result.list
                input.dataset.task = saved.id
                delete input.dataset.newTask
            }
            input.value = saved.title
            input.dataset.savedTitle = saved.title
            const age = input.parentElement.querySelector(".task-age")
            if (age) {
                age.disabled = false
                age.draggable = true
                age.title = "Click to complete; drag to reorder"
                age.textContent = "0"
                age.setAttribute("aria-label", "Mark task complete (0 days since last modification); drag to reorder")
            }
            status.textContent = ""
        } catch (error) {
            status.textContent = `${error.message} Your edit is still here; click the name and leave it to retry.`
        } finally {
            input.disabled = false
            resize(input)
        }
    }
    document.addEventListener("focusout", event => {
        const input = event.target
        if (!isTitle(input)) return
        const saving = saveTitle(input)
        pendingSaves.set(input, saving)
        saving.finally(() => {
            if (pendingSaves.get(input) === saving) pendingSaves.delete(input)
        })
    })

    function removeTaskRow(item) {
        const section = item.closest(".task-list")
        item.remove()
        if (!section.querySelector("li")) section.remove()
    }
    function addTask(panel) {
        if (panel.dataset.writable !== "true") {
            const connect = panel.querySelector('a[href^="/auth/google"]')
            if (connect) connect.focus()
            return
        }
        const existing = panel.querySelector('.task-title[data-new-task="true"]')
        if (existing) { existing.focus(); return }
        let section = panel.querySelector(".task-list")
        if (!section) {
            section = document.createElement("section")
            section.className = "task-list"
            section.append(document.createElement("ul"))
            panel.querySelector(".scroll").replaceChildren(section)
        }
        const item = document.createElement("li")
        const input = document.createElement("textarea")
        input.className = "task-title"
        input.rows = 1
        input.maxLength = 1024
        input.placeholder = "New task"
        input.setAttribute("aria-label", "Task name")
        input.dataset.newTask = "true"
        input.dataset.savedTitle = ""
        const age = document.createElement("button")
        age.type = "button"
        age.className = "task-age"
        age.textContent = "0"
        age.disabled = true
        age.title = "Finish naming this task first"
        const status = document.createElement("span")
        status.className = "task-save-status"
        status.setAttribute("role", "status")
        status.setAttribute("aria-live", "polite")
        item.append(input, age, status)
        section.querySelector("ul").prepend(item)
        input.focus()
        resize(input)
        input.scrollIntoView({ block: "nearest" })
    }
    document.addEventListener("click", async event => {
        const button = event.target.closest(".google-tasks .task-age")
        if (!button || button.disabled) return
        if (dragging || reordering || Date.now() < suppressClickUntil) {
            event.preventDefault()
            return
        }
        const item = button.closest("li")
        const input = item.querySelector(".task-title")
        const status = item.querySelector(".task-save-status")
        button.disabled = true
        try {
            await pendingSaves.get(input)
            if (input.value !== input.dataset.savedTitle) {
                status.textContent = "Save or cancel your name edit before completing this task."
                return
            }
            input.disabled = true
            status.textContent = ""
            const response = await fetch("/api/google/tasks/complete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ list: input.dataset.list, task: input.dataset.task }),
                signal: AbortSignal.timeout(20000),
            })
            const result = await response.json()
            if (!response.ok) throw new Error(result.error || "Couldn’t complete the task. Try again.")
            taskVersion++
            document.body.dispatchEvent(new Event("tasks-completed", { bubbles: true }))
            const section = item.closest(".task-list")
            item.remove()
            if (!section.querySelector("li")) section.remove()
        } catch (error) {
            status.textContent = error.message
        } finally {
            input.disabled = false
            button.disabled = false
        }
    })

    function clearDropMarkers() {
        document.querySelectorAll(".task-drop-before, .task-drop-after").forEach(item => {
            item.classList.remove("task-drop-before", "task-drop-after")
        })
    }
    function endDrag() {
        if (dragging) dragging.classList.remove("task-dragging")
        dragging = null
        clearDropMarkers()
        suppressClickUntil = Date.now() + 400
    }
    document.addEventListener("dragstart", event => {
        const handle = event.target.closest(".google-tasks .task-age")
        if (!handle) return
        const item = handle.closest("li")
        if (handle.disabled || hasDraft(item.closest(".google-tasks"))) {
            event.preventDefault()
            return
        }
        dragging = item
        item.classList.add("task-dragging")
        event.dataTransfer.effectAllowed = "move"
        event.dataTransfer.setData("text/plain", item.querySelector(".task-title").dataset.task)
        event.dataTransfer.setDragImage(item, 10, 10)
    })
    document.addEventListener("dragover", event => {
        if (!dragging) return
        clearDropMarkers()
        const target = event.target.closest(".task-list li")
        if (!target || target === dragging || target.parentElement !== dragging.parentElement) return
        event.preventDefault()
        event.dataTransfer.dropEffect = "move"
        const rect = target.getBoundingClientRect()
        target.classList.add(event.clientY < rect.top + rect.height / 2 ? "task-drop-before" : "task-drop-after")
    })
    document.addEventListener("dragend", endDrag)
    document.addEventListener("drop", async event => {
        if (!dragging) return
        event.preventDefault()
        const item = dragging
        const target = event.target.closest(".task-list li")
        if (!target || target === item || target.parentElement !== item.parentElement) {
            endDrag()
            return
        }
        const list = item.parentElement
        const original = [...list.children]
        const rect = target.getBoundingClientRect()
        const before = event.clientY < rect.top + rect.height / 2
        list.insertBefore(item, before ? target : target.nextSibling)
        endDrag()
        if (original.every((element, index) => list.children[index] === element)) return
        reordering = true
        const status = item.querySelector(".task-save-status")
        const controls = [...list.querySelectorAll(".task-title, .task-age")]
        controls.forEach(control => { control.disabled = true })
        status.textContent = ""
        try {
            const order = [...list.querySelectorAll(".task-title")].map(input => ({ list: input.dataset.list, task: input.dataset.task }))
            const response = await fetch("/api/google/tasks/reorder", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ order }),
                signal: AbortSignal.timeout(20000),
            })
            const result = await response.json()
            if (!response.ok) throw new Error(result.error || "Couldn’t save the task order. Try again.")
            taskVersion++
        } catch (error) {
            list.replaceChildren(...original)
            status.textContent = error.message
        } finally {
            reordering = false
            controls.forEach(control => { control.disabled = false })
        }
    })
})()
