import { Hono } from "hono"
import type { AppEnv } from "../../lib/hono"
import { deleteImage, listImages, saveImage } from "./service"

/** Mounted at /api/v1/files. Upload with the raw image as the body: PUT /images?name=people/mom.jpg */
export const filesApi = new Hono<AppEnv>()
    .get("/images", async c => c.json({ images: await listImages(c.env.ctx, c.req.query("prefix") ?? "") }))
    .put("/images", async c => c.json(await saveImage(c.env.ctx, c.req.query("name") ?? "", new Uint8Array(await c.req.arrayBuffer()))))
    .delete("/images", async c => {
        await deleteImage(c.env.ctx, c.req.query("name") ?? "")
        return c.json({ deleted: true })
    })
