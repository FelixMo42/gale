import { z } from "zod"

/** Where pictures live in R2; served at /files/images/<name> (see web/features/calendar/backgrounds.ts). */
export const IMAGE_PREFIX = "images/"
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024

export const IMAGE_TYPES = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif",
} as const

/** A file name like "sun.webp": letters, digits, - _ . and spaces. Images sit in one flat folder, so no "/". */
export const ImageName = z.string()
    .regex(/^(?!\.)(?!.*\.\.)[\w\-. ]+\.(png|jpe?g|webp|gif|avif)$/i, "Use a name like sun.webp, without folders (webp, png, jpg, gif or avif).")
    .max(200)

export type ImageSummary = { name: string; url: string; size: number; uploaded: number }
