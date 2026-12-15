import { describe, expect, it } from "vitest"
import { app } from "../../app"
import { signIn, withCtx, type FakeFetch } from "../../test/helpers"
import { getHabits } from "../habits/service"
import { completeTask, createTask, fetchOpenTasks, getTasks, renameTask, reorderTasks } from "./service"

/** A tiny fake of the Google Tasks API with two lists and paging. */
function googleTasks(calls: { url: URL; init: RequestInit }[] = []): FakeFetch {
    return (url, init) => {
        calls.push({ url, init })
        expect(new Headers(init.headers).get("Authorization")).toBe("Bearer test-token")
        if (url.pathname.endsWith("users/@me/lists")) {
            return Response.json(url.searchParams.has("pageToken")
                ? { items: [{ id: "second", title: "Home" }] }
                : { items: [{ id: "first", title: "Work" }], nextPageToken: "lists-page-2" })
        }
        if (init.method === "PATCH") return Response.json({ id: "open", title: JSON.parse(String(init.body)).title ?? "Open", status: "needsAction", updated: "2026-12-14T00:00:00Z" })
        if (init.method === "POST") return Response.json({ id: "new", title: JSON.parse(String(init.body)).title, status: "needsAction" })
        if (url.pathname.includes("second")) return Response.json({})
        return Response.json(url.searchParams.has("pageToken")
            ? { items: [{ id: "later", title: "Later", status: "needsAction" }] }
            : {
                items: [
                    { id: "open", title: "Open", status: "needsAction" },
                    { id: "done", status: "completed" },
                    { id: "deleted", status: "needsAction", deleted: true },
                    { id: "hidden", status: "needsAction", hidden: true },
                ], nextPageToken: "tasks-page-2",
            })
    }
}

describe("tasks", () => {
    it("loads every list and task page, excluding completed, hidden and deleted tasks", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        const lists = await withCtx(ctx => fetchOpenTasks(ctx), { fake: googleTasks(calls), connected: ["tasks"] })
        expect(lists.map(list => [list.title, list.tasks.map(task => task.id)])).toEqual([["Work", ["open", "later"]], ["Home", []]])
        expect(calls).toHaveLength(5)
        expect(calls[2]!.url.searchParams.get("showCompleted")).toBe("false")
    })

    it("loads the tasks of known lists alongside the lists, and skips lists that are gone", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        await withCtx(async ctx => {
            ctx.kv.set("google.tasks.cache", [{ id: "gone", title: "Old", tasks: [] }, { id: "first", title: "Work", tasks: [] }])
            const result = await getTasks(ctx)
            expect(result.tasks.map(item => item.task.id)).toEqual(["open", "later"])
            // Known lists start before the list of lists comes back.
            expect(calls.slice(0, 2).map(call => call.url.pathname)).toEqual(["/tasks/v1/lists/gone/tasks", "/tasks/v1/lists/first/tasks"])
        }, { fake: googleTasks(calls), connected: ["tasks"] })
    })

    it("keeps showing the saved tasks, with an error, when Google fails", async () => {
        await withCtx(async ctx => {
            const first = await getTasks(ctx)
            expect(first.tasks.map(item => item.task.id)).toEqual(["open", "later"])
            ctx.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch
            const second = await getTasks(ctx)
            expect(second.error).toBe("Unable to load Google Tasks.")
            expect(second.tasks.map(item => item.task.id)).toEqual(["open", "later"])
        }, { fake: googleTasks(), connected: ["tasks"] })
    })

    it("is empty and not connected before Google is connected", async () => {
        const result = await withCtx(ctx => getTasks(ctx))
        expect(result).toMatchObject({ connected: false, tasks: [] })
    })

    it("renames by patching only the title, and updates the saved copy", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        await withCtx(async ctx => {
            await getTasks(ctx)
            await renameTask(ctx, { list: "first", task: "open" }, "  Renamed ")
            expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ title: "Renamed" })
            expect(calls.at(-1)!.url.pathname).toBe("/tasks/v1/lists/first/tasks/open")
            ctx.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch
            expect((await getTasks(ctx)).tasks[0]!.task.title).toBe("Renamed")
        }, { fake: googleTasks(calls), connected: ["tasks"] })
    })

    it("completes a task, counts it toward Grow, and drops it from the list", async () => {
        const calls: { url: URL; init: RequestInit }[] = []
        await withCtx(async ctx => {
            await getTasks(ctx)
            await completeTask(ctx, { list: "first", task: "open" })
            expect(JSON.parse(String(calls.at(-1)!.init.body))).toEqual({ status: "completed" })
            expect(getHabits(ctx).completedToday).toBe(1)
            ctx.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch
            expect((await getTasks(ctx)).tasks.map(item => item.task.id)).toEqual(["later"])
        }, { fake: googleTasks(calls), connected: ["tasks"] })
    })

    it("creates new tasks in the first list, at the bottom of Gale's order", async () => {
        await withCtx(async ctx => {
            await getTasks(ctx)
            reorderTasks(ctx, [{ list: "first", task: "later" }, { list: "first", task: "open" }])
            const created = await createTask(ctx, "Write plan")
            expect(created).toMatchObject({ list: "first", task: { id: "new", title: "Write plan" } })
            ctx.fetch = (async () => new Response(null, { status: 500 })) as typeof fetch
            expect((await getTasks(ctx)).tasks.map(item => item.task.id)).toEqual(["later", "open", "new"])
        }, { fake: googleTasks(), connected: ["tasks"] })
    })

    it("refuses a reorder that doesn't name exactly the known tasks", async () => {
        await withCtx(async ctx => {
            await getTasks(ctx)
            expect(() => reorderTasks(ctx, [{ list: "first", task: "open" }])).toThrow("The task list changed")
        }, { fake: googleTasks(), connected: ["tasks"] })
    })

    it("gives a useful error when Google isn't connected for editing", async () => {
        await withCtx(async ctx => {
            await expect(renameTask(ctx, { list: "a", task: "b" }, "x")).rejects.toThrow("Reconnect Google Tasks to allow editing.")
        })
    })
})

describe("tasks API", () => {
    it("validates names before reaching Google, and refuses cross-origin writes", async () => {
        await withCtx(async ctx => {
            const cookie = await signIn(ctx)
            const empty = await app.request("http://gale.test/api/v1/tasks", {
                method: "POST", headers: { "Content-Type": "application/json", ...cookie }, body: JSON.stringify({ title: "   " }),
            }, { ctx })
            expect(empty.status).toBe(400)
            expect(await empty.json()).toEqual({ error: "Enter a task name between 1 and 1024 characters." })

            const cross = await app.request("http://gale.test/api/v1/tasks/first/open/complete", {
                method: "POST", headers: { Origin: "https://evil.example", ...cookie },
            }, { ctx })
            expect(cross.status).toBe(403)
        })
    })
})
