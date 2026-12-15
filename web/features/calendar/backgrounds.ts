import type { CSSProperties } from "react"
import type { CalendarEvent } from "../../../worker/features/calendar/schema"

/**
 * Tag → background picture for calendar events. Images live in R2 under
 * /files/.hidden/images/ (moved from the journal folder), or in /public.
 */
const whiteTint = "rgba(255, 255, 255, 0.5)"
const socialTint = "rgba(0, 0, 155, 0.4)"
const greenTint = "rgba(0, 155, 0, 0.4)"
const darkGreenTint = "#00452699"

type Background = { tags: string[]; image: string; tint?: string; filter?: string; placement?: string; zoom?: number; exactTitle?: boolean }

const BACKGROUNDS: Background[] = [
    { tags: ["wake up"], image: "sun.png", exactTitle: true },
    { tags: ["go to sleep"], image: "night.png", exactTitle: true },
    { tags: ["train", "drive", "bus"], image: "rail.png", placement: "repeat-y right center / 50%" },
    { tags: ["writers block"], image: "books.png", tint: "rgba(255, 255, 0, 0.5)" },
    { tags: ["exercise", "exersize"], image: "heart.jpg", tint: whiteTint },
    { tags: ["42"], image: "e42.png", tint: whiteTint },
    { tags: ["pse1", "pc"], image: "protection_civile.png", tint: whiteTint },
    { tags: ["work"], image: "work.png", tint: darkGreenTint },
    { tags: ["lunch", "dinner"], image: "food.png", tint: greenTint },
    { tags: ["meeting"], image: "meeting.png", tint: "rgba(255, 0, 0, 0.6)" },
    { tags: ["baby"], image: "charles.png", tint: socialTint },
    { tags: ["rats"], image: "/event-backgrounds/wallhaven-d85qlj.jpg", tint: "rgba(0, 0, 155, 0.3)", filter: "brightness(1.12)", exactTitle: true },
    { tags: ["media"], image: "/event-backgrounds/degas-ballet-rehearsal.jpg", tint: socialTint, exactTitle: true },
    { tags: ["party"], image: "/event-backgrounds/feast-of-saint-nicholas.jpg", tint: socialTint, exactTitle: true },
    { tags: ["nana"], image: "/event-backgrounds/nana-feast-prep.jpg", tint: darkGreenTint, placement: "no-repeat 34% 34% / cover", zoom: 1.5, exactTitle: true },
    ...["eli", "kate", "max", "miles", "mallika"].map(name => ({ tags: [name], image: `${name}.png`, tint: socialTint })),
]

export const imageUrl = (image: string) => image.startsWith("/") ? image : `/files/.hidden/images/${image}`

/** Events saved before tags existed get one from their title. */
function legacyTags(summary: string) {
    const name = summary.trim().toLowerCase()
    for (const { tags, exactTitle } of BACKGROUNDS) {
        const tag = tags.find(tag => exactTitle ? name === tag : name.includes(tag))
        if (tag) return [tag]
    }
    return []
}

/** The tags that decide an event's look: series tags first, then the occurrence's own. */
export function effectiveTags(event: CalendarEvent) {
    const own = event.tags ?? (event.seriesTags === undefined ? legacyTags(event.summary ?? "") : [])
    return [...(event.seriesTags ?? []), ...own]
}

export function eventBackground(tags: string[]): CSSProperties | undefined {
    for (const tag of tags) {
        const match = BACKGROUNDS.find(entry => entry.tags.includes(tag.toLowerCase()))
        if (!match) continue
        const { image, tint, filter, zoom, placement = "no-repeat center / cover" } = match
        const background = `#e3eef6 url(${imageUrl(image)}) ${placement}`
        return {
            "--gcal-event-background": tint ? `linear-gradient(${tint}, ${tint}), ${background}` : background,
            ...(filter ? { "--gcal-event-background-filter": filter } : {}),
            ...(zoom ? { "--gcal-event-background-zoom": zoom } : {}),
        } as CSSProperties
    }
}
