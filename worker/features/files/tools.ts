import { z } from "zod"
import { AppError } from "../../lib/context"
import { run, type RegisterTools } from "../../lib/mcp"
import { base64urlToBytes } from "../auth/service"
import { ImageName } from "./schema"
import { deleteImage, listImages, saveImage, saveImageFromUrl } from "./service"

export const filesTools: RegisterTools = (server, ctx) => {
    server.registerTool("list_images", {
        description: "Images stored in Gale (event backgrounds, habit tiles, photos). Names are what calendar tags and widgets refer to.",
        inputSchema: z.object({ prefix: z.string().optional().describe("Only names starting with this, e.g. \"people/\"") }),
        annotations: { readOnlyHint: true },
    }, ({ prefix }) => run(() => listImages(ctx, prefix)))

    server.registerTool("upload_image", {
        description: "Store an image in Gale (private: only Felix, signed in, can see it). Give either base64 data or an https URL to download. Replaces an image with the same name.",
        inputSchema: z.object({
            name: ImageName.describe("File name, e.g. sun.png or people/mom.jpg"),
            data_base64: z.string().optional().describe("The image bytes, base64-encoded"),
            url: z.string().optional().describe("Or: a public https URL to fetch the image from"),
        }),
        annotations: { idempotentHint: true },
    }, ({ name, data_base64, url }) => run(() => {
        if (url) return saveImageFromUrl(ctx, name, url)
        if (!data_base64) throw new AppError("Give data_base64 or url.", 400)
        const clean = data_base64.replace(/^data:[^,]*,/, "").replace(/\s/g, "").replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
        let bytes: Uint8Array
        try { bytes = base64urlToBytes(clean) } catch { throw new AppError("data_base64 isn't valid base64.", 400) }
        return saveImage(ctx, name, bytes)
    }))

    server.registerTool("delete_image", {
        description: "Delete a stored image.",
        inputSchema: z.object({ name: ImageName }),
        annotations: { destructiveHint: true },
    }, ({ name }) => run(() => deleteImage(ctx, name)))
}
