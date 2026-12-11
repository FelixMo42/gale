window.addEventListener("load", () => {
    maybeInsertTimestampHeading()

    const input = document.querySelector("#search-dialog input")
    input.oninput = () => search(input.value)
    input.onfocus = () => search(input.value)
    input.onkeydown = (event) => {
        if (event.key === "Enter") {
            document.querySelector("#results a:first-child").click()
        }
    }

    const modal = document.querySelector("#search-dialog")
    modal.addEventListener("click", (e) => {
        if (e.target === modal) modal.close()
    })

    modal.addEventListener("keydown", (event) => {
        if (event.key === "ArrowDown") {
            event.preventDefault()
            moveInList(+1)
        } else if (event.key === "ArrowUp") {
            event.preventDefault()
            moveInList(-1)
        }
    })

    document.addEventListener('keydown', (event) => {
        if ((event.ctrlKey || event.metaKey) && event.key in keybindings) {
            event.stopPropagation()
            keybindings[event.key](event)
        }

        if (event.key === "Escape" && modal.open) {
            event.preventDefault()

            if (modal.open) modal.close()
        }
    }, true)
})

async function search(q = "") {
    const html = await fetch(`/api/search?q=${q}`).then(r => r.text())
    document.getElementById("results").innerHTML = html
}

function moveInList(mod) {
    const items = getCurrentSearchList()
    let focus = items.indexOf(document.activeElement)
    if (focus === -1) { focus = 0 }
    const index = Math.min(Math.max(focus + mod, 0), items.length - 1)
    console.log(focus, mod, '=', index)
    items[index].focus()
}

function getCurrentSearchList() {
    return [...document.querySelectorAll("dialog #results a")]
}

const keybindings = {
    "h": (event) => {
        event.preventDefault()
        window.location.href = `/diary/${formatDateFile(new Date())}`
    },
    "p": (event) => {
        event.preventDefault()
        const modal = document.querySelector("#search-dialog")
        const input = document.querySelector("#search-dialog input")
        if (!modal.open) {
            input.value = ""
            modal.showModal()
        } else {
            input.focus()
        }
    },
    "s": (event) => {
        event.preventDefault()
        const todayPath = `/diary/${formatDateFile(new Date())}`

        if (window.location.pathname !== todayPath) {
            sessionStorage.setItem("insert-timestamp-heading", "1")
            window.location.href = todayPath
            return
        }

        insertTimestampHeading()
    }
}

function maybeInsertTimestampHeading() {
    if (sessionStorage.getItem("insert-timestamp-heading") !== "1") return
    sessionStorage.removeItem("insert-timestamp-heading")
    insertTimestampHeading()
}

function insertTimestampHeading(retries = 40) {
    const editor = document.querySelector("main .editor")
    if (!editor) return

    // Wait until editor content is loaded before editing.
    if (!editor.childNodes.length) {
        if (retries > 0) setTimeout(() => insertTimestampHeading(retries - 1), 50)
        return
    }

    const content = get_editor_text(editor)
    const needsLeadingBreak = content.length > 0 && !content.endsWith("\n")
    const text = `${needsLeadingBreak ? "\n" : ""}\n## ${formatTime(new Date())}\n\n`

    editor.focus()
    const edit = replace(editor, [content.length, content.length], text)
    register_edit(editor, edit, {
        key: "",
        metaKey: false,
        shiftKey: false,
        preventDefault() { },
    })
}

function formatDateFile(date) {
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, "0")
    const d = String(date.getDate()).padStart(2, "0")
    return `${y}-${m}-${d}`
}

function formatTime(date) {
    const h = String(date.getHours()).padStart(2, "0")
    const m = String(date.getMinutes()).padStart(2, "0")
    return `${h}:${m}`
}
