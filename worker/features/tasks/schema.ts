import { z } from "zod"

// Shared by the Worker (validation) and the web app (types). Keep it pure: no Worker imports.

export type GoogleTask = {
    id: string; title: string; status: string; updated?: string; due?: string; notes?: string
    deleted?: boolean; hidden?: boolean
}
export type GoogleTaskList = { id: string; title: string; tasks: GoogleTask[] }
export type OrderedTask = { list: string; task: GoogleTask }

export const TaskRef = z.object({ list: z.string().min(1), task: z.string().min(1) })
export type TaskRef = z.infer<typeof TaskRef>

const title = z.string().trim().min(1, "Enter a task name between 1 and 1024 characters.")
    .max(1024, "Enter a task name between 1 and 1024 characters.")

export const CreateTask = z.object({ title })
export const RenameTask = z.object({ title })
export const ReorderTasks = z.object({ order: z.array(TaskRef) })

export type TasksResponse = {
    connected: boolean
    writable: boolean
    tasks: OrderedTask[]
    completedToday: number
    /** Set when Google couldn't be reached and `tasks` is the last saved copy. */
    error?: string
}
