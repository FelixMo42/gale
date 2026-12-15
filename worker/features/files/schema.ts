import { z } from "zod"

/** Where pictures live in R2; served at /files/.hidden/images/<name> (see web/features/calendar/backgrounds.ts). */
export const IMAGE_PREFIX = ".hidden/images/"
export const MAX_IMAGE_BYTES = 15 * 1024 * 1024

export const IMAGE_TYPES = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", avif: "image/avif",
} as const

/** A file name like "sun.png" or "people/mom.jpg": letters, digits, - _ . and / folders. */
export const ImageName = z.string()
    .regex(/^(?!\/)(?!.*\.\.)(?!.*\/\/)[\w\-./ ]+\.(png|jpe?g|webp|gif|avif)$/i, "Use a name like sun.png or people/mom.jpg (png, jpg, webp, gif or avif).")
    .max(200)

export type ImageSummary = { name: string; url: string; size: number; uploaded: number }
