import { AppError, type Ctx } from "../../lib/context"
import { IMAGE_PREFIX, IMAGE_TYPES, ImageName, MAX_IMAGE_BYTES, type ImageSummary } from "./schema"

/**
 * Pictures (event backgrounds, habit tiles, photos of people) live in R2, never
 * in git. They are served only to signed-in browsers at /files/<key>.
 */

function bucket(ctx: Ctx) {
    if (!ctx.files) throw new AppError("Image storage (R2) isn't turned on for Gale yet.", 503)
    return ctx.files
}

function checkName(name: string) {
    const parsed = ImageName.safeParse(name)
    if (!parsed.success) throw new AppError(parsed.error.issues[0]!.message, 400)
    return parsed.data
}

const typeFor = (name: string) => IMAGE_TYPES[name.split(".").pop()!.toLowerCase() as keyof typeof IMAGE_TYPES]
const summary = (object: R2Object): ImageSummary => {
    const name = object.key.slice(IMAGE_PREFIX.length)
    return { name, url: `/files/${IMAGE_PREFIX}${name}`, size: object.size, uploaded: object.uploaded.getTime() }
}

/** Saves an image, replacing any with the same name. */
export async function saveImage(ctx: Ctx, name: string, bytes: Uint8Array): Promise<ImageSummary> {
    checkName(name)
    if (bytes.byteLength === 0) throw new AppError("The image is empty.", 400)
    if (bytes.byteLength > MAX_IMAGE_BYTES) throw new AppError("Images can be at most 15 MB.", 400)
    if (!looksLikeImage(bytes)) throw new AppError("That file isn't a PNG, JPEG, WebP, GIF or AVIF image.", 400)
    const object = await bucket(ctx).put(IMAGE_PREFIX + name, bytes, { httpMetadata: { contentType: typeFor(name) } })
    return summary(object)
}

/** Downloads an image from a public https URL and saves it. */
export async function saveImageFromUrl(ctx: Ctx, name: string, url: string): Promise<ImageSummary> {
    checkName(name)
    bucket(ctx)
    let parsed: URL
    try { parsed = new URL(url) } catch { throw new AppError("That isn't a valid URL.", 400) }
    if (parsed.protocol !== "https:") throw new AppError("Use an https:// URL.", 400)
    const response = await ctx.fetch(parsed, { redirect: "follow" }).catch(() => null)
    if (!response?.ok) throw new AppError(`Couldn't download the image (${response?.status ?? "network error"}).`, 502)
    const length = Number(response.headers.get("content-length") ?? 0)
    if (length > MAX_IMAGE_BYTES) throw new AppError("Images can be at most 15 MB.", 400)
    return saveImage(ctx, name, new Uint8Array(await response.arrayBuffer()))
}

export async function listImages(ctx: Ctx, prefix = ""): Promise<ImageSummary[]> {
    const images: ImageSummary[] = []
    let cursor: string | undefined
    do {
        const page = await bucket(ctx).list({ prefix: IMAGE_PREFIX + prefix, cursor, limit: 1000 })
        images.push(...page.objects.map(summary))
        cursor = page.truncated ? page.cursor : undefined
    } while (cursor && images.length < 5000)
    return images.sort((a, b) => a.name.localeCompare(b.name))
}

export async function deleteImage(ctx: Ctx, name: string) {
    checkName(name)
    const key = IMAGE_PREFIX + name
    if (!await bucket(ctx).head(key)) throw new AppError("No image with that name.", 404)
    await bucket(ctx).delete(key)
}

/** Checks magic bytes so only real images are stored (and served with an image type). */
function looksLikeImage(b: Uint8Array) {
    const starts = (...bytes: number[]) => bytes.every((byte, i) => b[i] === byte)
    const ascii = (offset: number, text: string) => [...text].every((c, i) => b[offset + i] === c.charCodeAt(0))
    return starts(0x89, 0x50, 0x4e, 0x47) // PNG
        || starts(0xff, 0xd8, 0xff) // JPEG
        || (ascii(0, "RIFF") && ascii(8, "WEBP"))
        || ascii(0, "GIF8")
        || (ascii(4, "ftyp") && (ascii(8, "avif") || ascii(8, "avis")))
}
