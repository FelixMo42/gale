import { expect, test } from "bun:test"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { tmpdir } from "node:os"

test("Calendar snapshots persist and follow event creation, date changes, deletion, and outages", () => {
    const directory = mkdtempSync(join(tmpdir(), "gale-calendar-cache-"))
    copyFileSync(new URL("../../tsconfig.json", import.meta.url), join(directory, "tsconfig.json"))
    const imports = `
        import { strict as assert } from "node:assert";
        import { set } from ${JSON.stringify(fileURLToPath(new URL("./api.ts", import.meta.url)))};
        import { cached_calendar_events, get_calendar_events, calendar_event_request } from ${JSON.stringify(fileURLToPath(new URL("./google_calendar.ts", import.meta.url)))};
        const day = new Date(2026, 11, 10), week = new Date(2026, 11, 7);
    `
    const run = (script: string) => {
        const result = Bun.spawnSync([process.execPath, "-e", imports + script], { cwd: directory, stdout: "pipe", stderr: "pipe" })
        expect(result.stderr.toString()).toBe("")
        expect(result.exitCode).toBe(0)
    }
    try {
        run(`
            set("google.tasks.tokens", { access_token: "test", refresh_token: "test", expires_at: Date.now()+3600000, scope: "https://www.googleapis.com/auth/calendar.events" });
            globalThis.fetch = async () => Response.json({ items: [] });
            await get_calendar_events(day, 1); await get_calendar_events(week, 7);
            const mutate = (method, body) => calendar_event_request(new Request("http://localhost:8042/api/google/calendar/events", {
                method, headers: { Origin: "http://localhost:8042", "Content-Type": "application/json" }, body: JSON.stringify(body),
            }));
            globalThis.fetch = async (_url, options) => Response.json({ ...JSON.parse(options.body), id: "abcde" });
            const input = { id: "abcde", summary: "Saved event", start: "2026-12-10", end: "2026-12-10", all_day: true };
            assert.equal((await mutate("POST", input)).status, 200);
            assert.equal(cached_calendar_events(day, 1)[0].summary, "Saved event");
            assert.equal(cached_calendar_events(week, 7)[0].id, "abcde");
            assert.equal((await mutate("PATCH", { ...input, start: "2026-12-11", end: "2026-12-11" })).status, 200);
            assert.equal(cached_calendar_events(day, 1).length, 0);
            assert.equal(cached_calendar_events(week, 7)[0].start.date, "2026-12-11");
            globalThis.fetch = async () => { throw new Error("offline") };
            await assert.rejects(get_calendar_events(week, 7));
            assert.equal(cached_calendar_events(week, 7)[0].id, "abcde");
        `)
        run(`
            assert.equal(cached_calendar_events(week, 7)[0].id, "abcde");
            globalThis.fetch = async () => new Response(null, { status: 204 });
            const response = await calendar_event_request(new Request("http://localhost:8042/api/google/calendar/events", {
                method: "DELETE", headers: { Origin: "http://localhost:8042", "Content-Type": "application/json" }, body: JSON.stringify({ id: "abcde" }),
            }));
            assert.equal(response.status, 200);
            assert.deepEqual(cached_calendar_events(week, 7), []);
        `)
    } finally { rmSync(directory, { recursive: true, force: true }) }
})
