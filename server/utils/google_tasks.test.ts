import { expect, test } from "bun:test"
import { fetch_open_tasks, google_tasks_callback, patch_task_title, rename_task_request, patch_task_complete, complete_task_request, insert_google_task, create_task_request } from "./google_tasks.ts"

test("loads every list and task page, excluding completed, hidden and deleted tasks", async () => {
    const calls: URL[] = []
    const request = (async (input: string | URL | Request, options?: RequestInit) => {
        const url = new URL(String(input))
        calls.push(url)
        expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer test-token")
        if (url.pathname.endsWith("users/@me/lists")) {
            return Response.json(url.searchParams.has("pageToken")
                ? { items: [{ id: "second", title: "Home" }] }
                : { items: [{ id: "first", title: "Work" }], nextPageToken: "lists-page-2" })
        }
        expect(url.searchParams.get("showCompleted")).toBe("false")
        expect(url.searchParams.get("showAssigned")).toBe("true")
        if (url.pathname.includes("second")) return Response.json({})
        return Response.json(url.searchParams.has("pageToken")
            ? { items: [{ id: "later", title: "Later", status: "needsAction" }] }
            : { items: [
                { id: "open", title: "Open", status: "needsAction" },
                { id: "done", status: "completed" },
                { id: "deleted", status: "needsAction", deleted: true },
                { id: "hidden", status: "needsAction", hidden: true },
            ], nextPageToken: "tasks-page-2" })
    }) as typeof fetch
    const lists = await fetch_open_tasks("test-token", request)
    expect(lists.map(list => [list.title, list.tasks.map(task => task.id)])).toEqual([
        ["Work", ["open", "later"]], ["Home", []],
    ])
    expect(calls).toHaveLength(5)
})

test("API failures are reported rather than shown as an empty task list", async () => {
    const request = (async () => new Response(null, { status: 401 })) as unknown as typeof fetch
    await expect(fetch_open_tasks("expired", request)).rejects.toThrow("Unable to load Google Tasks.")
})

test("OAuth callback rejects unsolicited authorization codes", async () => {
    const response = await google_tasks_callback(new Request("http://localhost:8042/auth/google/callback?code=untrusted&state=unknown"))
    expect(response.status).toBe(400)
})

test("renaming patches only the title of the specified task", async () => {
    let called = false
    const request = (async (input: string | URL | Request, options?: RequestInit) => {
        called = true
        expect(String(input)).toBe("https://tasks.googleapis.com/tasks/v1/lists/list%2Fone/tasks/task%2Ftwo")
        expect(options?.method).toBe("PATCH")
        expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer edit-token")
        expect(JSON.parse(String(options?.body))).toEqual({ title: "Updated name" })
        return Response.json({ id: "task/two", title: "Updated name", status: "needsAction" })
    }) as typeof fetch
    const result = await patch_task_title("edit-token", "list/one", "task/two", " Updated name ", request)
    expect(result.title).toBe("Updated name")
    expect(called).toBe(true)
})

test("invalid task names never reach Google", async () => {
    let calls = 0
    const request = (async () => { calls++; return Response.json({}) }) as unknown as typeof fetch
    for (const title of ["", "   ", "x".repeat(1025)]) {
        await expect(patch_task_title("token", "list", "task", title, request)).rejects.toThrow("Enter a task name")
    }
    expect(calls).toBe(0)
})

test("read-only connections get a useful editing error", async () => {
    const request = (async () => new Response(null, { status: 403 })) as unknown as typeof fetch
    await expect(patch_task_title("read-only", "list", "task", "Title", request)).rejects.toThrow("Reconnect Google Tasks to allow editing.")
})

test("rename endpoint rejects cross-origin requests and saves valid same-origin edits", async () => {
    let calls = 0
    const rename = async (list: string, task: string, title: string) => {
        calls++
        expect([list, task, title]).toEqual(["list", "task", "New name"])
        return { id: task, title, status: "needsAction" }
    }
    const request = (origin: string, title: unknown = "New name") => new Request("http://localhost:8042/api/google/tasks/rename", {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ list: "list", task: "task", title }),
    })
    expect((await rename_task_request(request("https://other.example"), rename)).status).toBe(403)
    expect((await rename_task_request(request("http://localhost:8042", null), rename)).status).toBe(400)
    expect(calls).toBe(0)
    const response = await rename_task_request(request("http://localhost:8042"), rename)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ title: "New name" })
    expect(calls).toBe(1)
})

test("completion patches only the task status", async () => {
    const request = (async (input: string | URL | Request, options?: RequestInit) => {
        expect(String(input)).toBe("https://tasks.googleapis.com/tasks/v1/lists/list%2Fone/tasks/task%2Ftwo")
        expect(options?.method).toBe("PATCH")
        expect(JSON.parse(String(options?.body))).toEqual({ status: "completed" })
        return Response.json({ id: "task/two", title: "Task", status: "completed" })
    }) as typeof fetch
    expect((await patch_task_complete("token", "list/one", "task/two", request)).status).toBe("completed")
    const failure = (async () => new Response(null, { status: 500 })) as unknown as typeof fetch
    await expect(patch_task_complete("token", "list", "task", failure)).rejects.toThrow("Couldn’t update the task.")
})

test("completion endpoint rejects invalid and cross-origin requests", async () => {
    let calls = 0
    const complete = async (list: string, task: string) => {
        calls++
        expect([list, task]).toEqual(["list", "task"])
    }
    const request = (origin: string, task: unknown = "task") => new Request("http://localhost:8042/api/google/tasks/complete", {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({ list: "list", task }),
    })
    expect((await complete_task_request(request("https://other.example"), complete)).status).toBe(403)
    expect((await complete_task_request(request("http://localhost:8042", null), complete)).status).toBe(400)
    expect(calls).toBe(0)
    const response = await complete_task_request(request("http://localhost:8042"), complete)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ completed: true })
    expect(calls).toBe(1)
})

test("creation inserts a named task into the specified Google list", async () => {
    let calls = 0
    const request = (async (input: string | URL | Request, options?: RequestInit) => {
        calls++
        expect(String(input)).toBe("https://tasks.googleapis.com/tasks/v1/lists/list%2Fone/tasks")
        expect(options?.method).toBe("POST")
        expect(new Headers(options?.headers).get("Authorization")).toBe("Bearer token")
        expect(JSON.parse(String(options?.body))).toEqual({ title: "New task" })
        return Response.json({ id: "new", title: "New task", status: "needsAction" })
    }) as typeof fetch
    expect((await insert_google_task("token", "list/one", " New task ", request)).id).toBe("new")
    await expect(insert_google_task("token", "list", " ", request)).rejects.toThrow("Enter a task name")
    expect(calls).toBe(1)
})

test("creation endpoint validates names and rejects cross-origin requests", async () => {
    let calls = 0
    const create = async (title: string) => {
        calls++
        return { list: "list", task: { id: "new", title, status: "needsAction" } }
    }
    const request = (title: unknown, origin = "http://localhost:8042") => new Request("http://localhost:8042/api/google/tasks/create", {
        method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ title }),
    })
    expect((await create_task_request(request("New", "https://other.example"), create)).status).toBe(403)
    for (const title of [null, "", " ", "x".repeat(1025)]) {
        expect((await create_task_request(request(title), create)).status).toBe(400)
    }
    expect(calls).toBe(0)
    const response = await create_task_request(request("New"), create)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ list: "list", task: { id: "new", title: "New", status: "needsAction" } })
    expect(calls).toBe(1)
})
