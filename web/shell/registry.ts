import type { WidgetDef } from "./widget"
import { authWidgets } from "../features/auth/widgets"
import { calendarWidgets } from "../features/calendar/widgets"
import { devicesWidgets } from "../features/devices/widgets"
import { eventsWidgets } from "../features/events/widgets"
import { filesWidgets } from "../features/files/widgets"
import { gmailWidgets } from "../features/gmail/widgets"
import { habitsWidgets } from "../features/habits/widgets"
import { journalWidgets } from "../features/journal/widgets"
import { tasksWidgets } from "../features/tasks/widgets"

/** Every widget Gale knows. Add a feature's widgets here once. */
export const WIDGETS: Record<string, WidgetDef> = Object.fromEntries(
    [...calendarWidgets, ...tasksWidgets, ...gmailWidgets, ...habitsWidgets, ...journalWidgets, ...authWidgets, ...devicesWidgets, ...filesWidgets, ...eventsWidgets].map(widget => [widget.id, widget]),
)
