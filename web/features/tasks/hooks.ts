import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { OrderedTask, TasksResponse } from "../../../worker/features/tasks/schema"
import { api } from "../../api/client"

export const TASKS_KEY = ["tasks"] as const

export function useTasks({ paused = false } = {}) {
    return useQuery({ queryKey: TASKS_KEY, queryFn: api.tasks.list, refetchInterval: paused ? false : 60000 })
}

/** Change the cached task list right away (the server already has the change). */
export function useUpdateTasks() {
    const client = useQueryClient()
    return (change: (tasks: OrderedTask[]) => OrderedTask[]) =>
        client.setQueryData<TasksResponse>(TASKS_KEY, current => current && { ...current, tasks: change(current.tasks) })
}
