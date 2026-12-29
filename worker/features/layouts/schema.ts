import { z } from "zod"

/**
 * A screen is a row of columns, each a stack of widgets. Widgets are named
 * "<feature>.<widget>" and must exist in web/shell/registry.ts. Layouts are
 * stored on the server so every device (and agents) see the same dashboard.
 */
export const Column = z.object({
    /** "sidebar" = narrow fixed column, "main" = takes the remaining space. */
    size: z.enum(["sidebar", "main"]),
    widgets: z.array(z.string().regex(/^[a-z]+\.[a-zA-Z]+$/)).max(20),
})
export const Layout = z.object({ columns: z.array(Column).min(1).max(4) })
export type Layout = z.infer<typeof Layout>

export const SCREENS = ["diary", "note", "notes", "settings", "events", "graph"] as const
export const Screen = z.enum(SCREENS)
export type Screen = z.infer<typeof Screen>

export const DEFAULT_LAYOUTS: Record<Screen, Layout> = {
    diary: {
        columns: [
            { size: "sidebar", widgets: ["calendar.month", "tasks.list", "gmail.inbox", "habits.row"] },
            { size: "main", widgets: ["calendar.week"] },
        ],
    },
    note: {
        columns: [
            { size: "sidebar", widgets: ["calendar.month", "tasks.list"] },
            { size: "main", widgets: ["journal.editor"] },
            { size: "sidebar", widgets: ["journal.backlinks"] },
        ],
    },
    /** Notes under notes/: linked to each other, so the sidebars show how they connect. */
    notes: {
        columns: [
            { size: "sidebar", widgets: ["calendar.month", "tasks.list", "journal.missing"] },
            { size: "main", widgets: ["journal.editor"] },
            { size: "sidebar", widgets: ["journal.map", "journal.backlinks"] },
        ],
    },
    events: {
        columns: [
            { size: "main", widgets: ["events.list"] },
            { size: "sidebar", widgets: ["events.feeds"] },
        ],
    },
    graph: { columns: [{ size: "main", widgets: ["journal.graph"] }] },
    settings: { columns: [{ size: "main", widgets: ["auth.passkeys", "auth.agents", "devices.linked", "files.images"] }] },
}
