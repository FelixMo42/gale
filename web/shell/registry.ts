import type { WidgetDef } from "./widget"
import { calendarWidgets } from "../features/calendar/widgets"
import { gmailWidgets } from "../features/gmail/widgets"
import { habitsWidgets } from "../features/habits/widgets"
import { journalWidgets } from "../features/journal/widgets"
import { tasksWidgets } from "../features/tasks/widgets"

/** Every widget Gale knows. Add a feature's widgets here once. */
export const WIDGETS: Record<string, WidgetDef> = Object.fromEntries(
    [...calendarWidgets, ...tasksWidgets, ...gmailWidgets, ...habitsWidgets, ...journalWidgets].map(widget => [widget.id, widget]),
)
