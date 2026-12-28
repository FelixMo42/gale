import type { WidgetDef } from "../../shell/widget"
import { Inbox } from "../gmail/widgets"
import { TasksPanel } from "./TasksPanel"

/** Tasks and Gmail in one panel: tasks first, then the latest inbox threads. */
function TasksAndInbox() {
    return <TasksPanel><Inbox /></TasksPanel>
}

export const tasksWidgets: WidgetDef[] = [
    { id: "tasks.list", title: "Tasks", sizes: ["sidebar", "main"], component: () => <TasksPanel />, className: "flex col" },
    { id: "tasks.inbox", title: "Tasks and inbox", sizes: ["sidebar", "main"], component: TasksAndInbox, className: "flex col" },
]
