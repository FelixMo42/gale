import { get, set } from "./api.ts"
import { format_date_file, yesterday } from "./time.ts"

const day_key = (date: Date) => `grow.completions.${format_date_file(date)}`

export function record_task_completion(list: string, task: string, date = new Date()) {
    const key = day_key(date)
    const completed = new Set(get<string[]>(key) ?? [])
    completed.add(JSON.stringify([list, task]))
    set(key, [...completed])
}

export function get_grow_streak(date = new Date()) {
    const met_goal = (day: Date) => (get<string[]>(day_key(day))?.length ?? 0) >= 3
    // Today still has time to reach the goal; yesterday must already have met it.
    let day = met_goal(date) ? date : yesterday(date)
    let streak = 0
    while (met_goal(day)) {
        streak++
        day = yesterday(day)
    }
    return streak
}
