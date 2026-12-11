import { expect, test } from "bun:test"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

test("tasks persist across page opens and restarts, including edits and refresh failures", () => {
    // Use a separate database so these checks cannot change the user's tasks or tokens.
    const directory = mkdtempSync(join(tmpdir(), "gale-tasks-cache-"))
    copyFileSync(new URL("../../tsconfig.json", import.meta.url), join(directory, "tsconfig.json"))
    const imports = `
        import { strict as assert } from "node:assert";
        import { get, set } from ${JSON.stringify(fileURLToPath(new URL("./api.ts", import.meta.url)))};
        import { format_date_file } from ${JSON.stringify(fileURLToPath(new URL("./time.ts", import.meta.url)))};
        import { get_open_tasks, get_cached_tasks, get_ordered_tasks, reorder_tasks_request, rename_google_task, complete_google_task, create_google_task } from ${JSON.stringify(fileURLToPath(new URL("./google_tasks.ts", import.meta.url)))};
        import { GoogleTasksWidget } from ${JSON.stringify(fileURLToPath(new URL("../google_tasks.tsx", import.meta.url)))};
    `
    const run = (script: string) => {
        const result = Bun.spawnSync([process.execPath, "-e", imports + script], { cwd: directory, stdout: "pipe", stderr: "pipe" })
        expect(result.stderr.toString()).toBe("")
        expect(result.exitCode).toBe(0)
    }
    try {
        run(`
            assert.deepEqual(get_cached_tasks(), []);
            assert.ok(!String(GoogleTasksWidget()).includes("Loading"));
            assert.ok(!String(GoogleTasksWidget()).includes("textarea"));
            set("google.tasks.tokens", { access_token: "test", refresh_token: "test", expires_at: Date.now() + 3600000, scope: "https://www.googleapis.com/auth/tasks" });
            let fail = false;
            globalThis.fetch = async (url, options) => {
                if (fail) throw new Error("offline");
                if (options?.method === "PATCH") return Response.json({ id: "task", title: "Renamed", updated: "2026-12-10T12:00:00Z" });
                return Response.json({ items: String(url).includes("users/@me/lists")
                    ? [{ id: "list", title: "Tasks" }]
                    : [{ id: "task", title: "Cached task", status: "needsAction" }] });
            };
            await get_open_tasks();
            assert.ok(String(GoogleTasksWidget()).includes("Cached task"));
            fail = true;
            await assert.rejects(get_open_tasks());
            assert.equal(get_cached_tasks()[0].tasks[0].title, "Cached task");
            fail = false;
            await rename_google_task("list", "task", "Renamed");
            assert.ok(String(GoogleTasksWidget()).includes("Renamed"));
            assert.equal(get_cached_tasks()[0].tasks[0].updated, "2026-12-10T12:00:00Z");
        `)
        run(`
            assert.equal(get_cached_tasks()[0].tasks[0].title, "Renamed");
            assert.ok(String(GoogleTasksWidget()).includes("Renamed"));
            globalThis.fetch = async () => new Response(null, { status: 500 });
            await assert.rejects(complete_google_task("list", "task"));
            assert.equal(get("grow.completions." + format_date_file(new Date())), undefined);
            assert.equal(get_cached_tasks()[0].tasks[0].title, "Renamed");
            globalThis.fetch = async () => Response.json({ id: "task", status: "completed" });
            await complete_google_task("list", "task");
            assert.equal(get("grow.completions." + format_date_file(new Date())).length, 1);
            assert.deepEqual(get_cached_tasks()[0].tasks, []);
            assert.ok(!String(GoogleTasksWidget()).includes("textarea"));
            globalThis.fetch = async () => Response.json({ items: [] });
            await get_open_tasks();
            assert.deepEqual(get_cached_tasks(), []);
            assert.ok(!String(GoogleTasksWidget()).includes("textarea"));
        `)
        run(`
            set("google.tasks.cache", [
                { id: "one", title: "One", tasks: [{ id: "a", title: "A" }, { id: "b", title: "B" }] },
                { id: "two", title: "Two", tasks: [{ id: "a", title: "Other A" }] },
            ]);
            const order = [{ list: "one", task: "b" }, { list: "two", task: "a" }, { list: "one", task: "a" }];
            const request = (order, origin = "http://localhost:8042") => new Request("http://localhost:8042/api/google/tasks/reorder", {
                method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ order }),
            });
            assert.equal((await reorder_tasks_request(request(order, "https://other.example"))).status, 403);
            assert.equal((await reorder_tasks_request(request([order[0], order[0], order[2]]))).status, 409);
            assert.equal((await reorder_tasks_request(request([{ task: 3 }]))).status, 400);
            assert.equal((await reorder_tasks_request(request(order))).status, 200);
            assert.deepEqual(get_ordered_tasks(get_cached_tasks()).map(item => item.task.title), ["B", "Other A", "A"]);
        `)
        run(`
            assert.deepEqual(get_ordered_tasks(get_cached_tasks()).map(item => item.task.title), ["B", "Other A", "A"]);
            const lists = get_cached_tasks();
            lists[0].tasks.unshift({ id: "new", title: "New" });
            assert.deepEqual(get_ordered_tasks(lists).map(item => item.task.title), ["B", "Other A", "A", "New"]);
            const html = String(GoogleTasksWidget());
            assert.ok(html.indexOf('data-task="b"') < html.indexOf('Other A'));
            assert.ok(html.includes('draggable="true"'));
        `)
        run(`
            const before = get_cached_tasks();
            globalThis.fetch = async () => new Response(null, { status: 500 });
            await assert.rejects(create_google_task("New task"));
            assert.deepEqual(get_cached_tasks(), before);
            globalThis.fetch = async () => Response.json({ id: "created", title: "New task", status: "needsAction" });
            const result = await create_google_task("New task");
            assert.equal(result.list, "one");
            assert.deepEqual(get_ordered_tasks(get_cached_tasks()).map(item => item.task.title), ["B", "Other A", "A", "New task"]);
        `)
        run(`
            assert.equal(get_ordered_tasks(get_cached_tasks()).at(-1).task.id, "created");
            set("google.tasks.cache", []);
            let calls = 0;
            globalThis.fetch = async (url, options) => {
                calls++;
                if (options?.method === "POST") {
                    assert.ok(String(url).includes("/lists/default-list/tasks"));
                    return Response.json({ id: "first", title: "First task", status: "needsAction" });
                }
                return Response.json({ items: [{ id: "default-list", title: "My Tasks" }] });
            };
            await create_google_task("First task");
            assert.equal(calls, 2);
            assert.equal(get_cached_tasks()[0].title, "My Tasks");
            assert.equal(get_ordered_tasks(get_cached_tasks())[0].task.id, "first");
        `)
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
})
