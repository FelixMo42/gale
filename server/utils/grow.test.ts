import { expect, test } from "bun:test"
import { copyFileSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

test("Grow advances once at three distinct completions and resets after a missed local day", () => {
    const directory = mkdtempSync(join(tmpdir(), "gale-grow-"))
    copyFileSync(new URL("../../tsconfig.json", import.meta.url), join(directory, "tsconfig.json"))
    const script = `
        import { strict as assert } from "node:assert";
        import { record_task_completion as record, get_grow_streak as streak } from ${JSON.stringify(fileURLToPath(new URL("./grow.ts", import.meta.url)))};
        import { HabitWidget } from ${JSON.stringify(fileURLToPath(new URL("../widgets.tsx", import.meta.url)))};
        const day = n => new Date(2026, 11, n, 12);
        const qualify = date => { for (const id of ["a", "b", "c"]) record("list", id, date) };
        assert.equal(streak(day(1)), 0);
        record("list", "a", day(1)); record("list", "b", day(1));
        assert.equal(streak(day(1)), 0);
        record("list", "b", day(1));
        assert.equal(streak(day(1)), 0, "duplicates must not count twice");
        record("list", "c", day(1));
        assert.equal(streak(day(1)), 1);
        record("list", "d", day(1));
        assert.equal(streak(day(1)), 1, "extra completions must not advance twice");
        assert.equal(streak(day(2)), 1, "today has until midnight to qualify");
        qualify(day(2));
        assert.equal(streak(day(2)), 2);
        record("list", "a", day(3)); record("list", "b", day(3));
        assert.equal(streak(day(3)), 2);
        assert.equal(streak(day(4)), 0, "yesterday missed the goal");
        qualify(day(4));
        assert.equal(streak(day(4)), 1, "a new streak starts after the missed day");
        assert.equal(streak(day(7)), 0, "missing multiple days resets even while the app was closed");
        qualify(new Date(2026, 11, 31, 23, 59));
        assert.equal(streak(new Date(2027, 0, 1, 0, 0)), 1);
        qualify(new Date(2027, 0, 1, 0, 1));
        assert.equal(streak(new Date(2027, 0, 1, 12)), 2);
        qualify(new Date(2026, 2, 7, 12)); qualify(new Date(2026, 2, 8, 12));
        assert.equal(streak(new Date(2026, 2, 9, 0, 1)), 2, "DST must not break consecutive days");
        const grow = String(HabitWidget()).match(/<div[^>]*garden\\.png[^>]*>/)[0];
        assert.ok(grow.includes('cursor:default'));
        assert.ok(grow.includes('hx-get="/api/habits/grow"'));
        assert.ok(grow.includes('hx-trigger="every 60s, tasks-completed from:body"'));
    `
    try {
        const result = Bun.spawnSync([process.execPath, "-e", script], {
            cwd: directory, env: { ...process.env, TZ: "America/Los_Angeles" }, stdout: "pipe", stderr: "pipe",
        })
        expect(result.stderr.toString()).toBe("")
        expect(result.exitCode).toBe(0)
    } finally {
        rmSync(directory, { recursive: true, force: true })
    }
})
