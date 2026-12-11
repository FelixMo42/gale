import { expect, test } from "bun:test"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { tmpdir } from "node:os"

test("Calendar snapshots persist and follow event changes, series tags, and outages", () => {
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
        run(`
            const parent = { id: "series", etag: '"parent-v1"', start: { date: "2026-10-15" }, end: { date: "2026-10-16" } };
            const first = { id: "series_first", recurringEventId: parent.id, etag: '"instance-v1"', start: { date: "2026-12-10" }, end: { date: "2026-12-11" } };
            const second = { ...first, id: "series_second", start: { date: "2026-12-11" }, end: { date: "2026-12-12" }, extendedProperties: { private: { galeTags: '["meeting"]' } } };
            const unrelated = { ...second, id: "other", recurringEventId: undefined };
            let properties;
            let patches = 0;
            globalThis.fetch = async (input, options) => {
                const url = new URL(input);
                if (options.method === "PATCH") {
                    assert.ok(url.pathname.endsWith("/series"));
                    assert.equal(url.searchParams.get("sendUpdates"), "none");
                    assert.equal(new Headers(options.headers).get("If-Match"), parent.etag);
                    properties = { private: { galeSeriesTags: patches++ === 0 ? '["rats"]' : '[]', galeTaggedSeries: "1" } };
                    assert.deepEqual(JSON.parse(options.body), { extendedProperties: properties });
                    return Response.json({ ...parent, extendedProperties: properties });
                }
                if (url.pathname.endsWith("/series_first")) return Response.json(first);
                if (url.pathname.endsWith("/series")) return Response.json(parent);
                if (url.searchParams.get("singleEvents") === "false") {
                    assert.equal(url.searchParams.get("privateExtendedProperty"), "galeTaggedSeries=1");
                    return Response.json({ items: properties ? [{ ...parent, extendedProperties: properties }] : [] });
                }
                const items = url.searchParams.get("timeMin") === day.toISOString() ? [first] : [first, second, unrelated];
                return Response.json({ items });
            };
            await get_calendar_events(day, 1);
            await get_calendar_events(week, 7);
            const save = tags => calendar_event_request(new Request("http://localhost:8042/api/google/calendar/events", {
                method: "PATCH", headers: { Origin: "http://localhost:8042", "Content-Type": "application/json" },
                body: JSON.stringify({ id: first.id, etag: first.etag, tags_only: true, whole_series: true, tags }),
            }));
            assert.equal((await save(["rats"])).status, 200);
            assert.deepEqual(cached_calendar_events(day, 1)[0].seriesTags, ["rats"]);
            const refreshed = await get_calendar_events(week, 7);
            assert.deepEqual(refreshed.find(e => e.id === second.id).seriesTags, ["rats"]);
            assert.deepEqual(refreshed.find(e => e.id === second.id).extendedProperties, second.extendedProperties);
            assert.equal(refreshed.find(e => e.id === unrelated.id).seriesTags, undefined);
            assert.equal((await save([])).status, 200);
            assert.deepEqual(cached_calendar_events(week, 7).find(e => e.id === second.id).seriesTags, []);
            assert.equal(patches, 2);
        `)
    } finally { rmSync(directory, { recursive: true, force: true }) }
})
