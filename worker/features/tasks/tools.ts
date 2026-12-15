import { z } from "zod"
import { run, type RegisterTools } from "../../lib/mcp"
import { TaskRef } from "./schema"
import { completeTask, createTask, getTasks, renameTask } from "./service"

export const tasksTools: RegisterTools = (server, ctx) => {
    server.registerTool("list_tasks", {
        description: "Felix's open Google Tasks in his order, with how many he completed today. Each task has a list and task id for the other task tools.",
        annotations: { readOnlyHint: true },
    }, () => run(() => getTasks(ctx)))

    server.registerTool("create_task", {
        description: "Add a Google Task at the end of Felix's list.",
        inputSchema: z.object({ title: z.string().min(1).max(1024) }),
    }, ({ title }) => run(() => createTask(ctx, title)))

    server.registerTool("rename_task", {
        description: "Change a task's title.",
        inputSchema: TaskRef.extend({ title: z.string().min(1).max(1024) }),
        annotations: { idempotentHint: true },
    }, ({ list, task, title }) => run(() => renameTask(ctx, { list, task }, title)))

    server.registerTool("complete_task", {
        description: "Mark a task done (counts toward the Grow habit).",
        inputSchema: TaskRef,
        annotations: { idempotentHint: true },
    }, ({ list, task }) => run(() => completeTask(ctx, { list, task })))
}
