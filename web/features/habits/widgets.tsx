import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { CSSProperties } from "react"
import type { HabitName } from "../../../worker/features/habits/schema"
import { api } from "../../api/client"
import type { WidgetDef } from "../../shell/widget"

const tile = (image: string, clickable = true): CSSProperties => ({
    background: `url(/files/.hidden/images/${image}) center / cover`,
    color: "black", padding: "5px", textAlign: "center", cursor: clickable ? "pointer" : "default",
})

/** Yoga and Live are tapped once a day; Grow counts days with 3+ tasks completed in Gale. */
function Habits() {
    const client = useQueryClient()
    const { data } = useQuery({ queryKey: ["habits"], queryFn: api.habits.get, refetchInterval: 60000 })
    const tap = useMutation({
        mutationFn: (name: HabitName) => api.habits.tap(name),
        onSuccess: result => client.setQueryData(["habits"], result),
    })
    return <div className="flex row">
        <button type="button" className="flex habit" style={tile("heart.jpg")} onClick={() => tap.mutate("yoga")} title="Yoga streak">
            {data?.streaks.yoga ?? "—"}
        </button>
        <div className="flex habit" style={tile("garden.png", false)} title="Consecutive days completing at least three tasks">
            {data?.grow ?? "—"}
        </div>
        <button type="button" className="flex habit" style={tile("water.png")} onClick={() => tap.mutate("live")} title="Live streak">
            {data?.streaks.live ?? "—"}
        </button>
    </div>
}

export const habitsWidgets: WidgetDef[] = [
    { id: "habits.row", title: "Habits", sizes: ["sidebar"], component: Habits },
]
