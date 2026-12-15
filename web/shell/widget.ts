import type { ComponentType } from "react"
import type { Day } from "../../shared/time"
import type { Screen } from "../../worker/features/layouts/schema"

/** What every widget is told about where it is. */
export type WidgetProps = {
    screen: Screen
    /** The day the screen is about (the diary date, or today). */
    day: Day
    /** Month shown by the month grid, as "YYYY-MM" (from ?m=). */
    month?: string
    /** On a note screen, the note's path, e.g. "blog/ideas.md". */
    notePath?: string
    size: "sidebar" | "main"
}

/**
 * A widget is a self-contained piece of UI. Features declare their widgets in
 * web/features/<feature>/widgets.ts; web/shell/registry.ts collects them; layouts
 * (stored on the server) say which widgets each screen shows.
 */
export type WidgetDef = {
    /** "<feature>.<name>", the id layouts refer to. */
    id: string
    title: string
    sizes: ("sidebar" | "main")[]
    component: ComponentType<WidgetProps>
    /** Extra class names for the widget's frame. */
    className?: string
}
