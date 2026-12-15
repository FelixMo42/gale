import type { WidgetDef } from "../../shell/widget"
import { TasksPanel } from "./TasksPanel"

export const tasksWidgets: WidgetDef[] = [
    { id: "tasks.list", title: "Tasks", sizes: ["sidebar", "main"], component: TasksPanel, className: "flex col" },
]
