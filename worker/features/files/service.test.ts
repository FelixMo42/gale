import { describe, expect, it } from "vitest"
import { app } from "../../app"
import { signIn, withCtx } from "../../test/helpers"
import { deleteImage, listImages, saveImage, saveImageFromUrl } from "./service"

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
const unique = () => `t${crypto.randomUUID().slice(0, 8)}-`

describe("images", () => {
    it("saves, lists and deletes images", () => withCtx(async ctx => {
        const dir = unique()
        const saved = await saveImage(ctx, `${dir}sun.png`, PNG)
        expect(saved).toMatchObject({ name: `${dir}sun.png`, url: `/files/images/${dir}sun.png`, size: PNG.byteLength })
        const object = await ctx.files!.get(`images/${dir}sun.png`)
        expect(object?.httpMetadata?.contentType).toBe("image/png")
        expect((await listImages(ctx, dir)).map(i => i.name)).toEqual([`${dir}sun.png`])
        await deleteImage(ctx, `${dir}sun.png`)
        expect(await listImages(ctx, dir)).toEqual([])
        await expect(deleteImage(ctx, `${dir}sun.png`)).rejects.toThrow("No image")
    }))

    it("refuses files that aren't images and unsafe names", () => withCtx(async ctx => {
        await expect(saveImage(ctx, `${unique()}a.png`, new TextEncoder().encode("<svg onload=alert(1)>"))).rejects.toThrow("isn't a PNG")
        await expect(saveImage(ctx, "../secret.png", PNG)).rejects.toThrow()
        await expect(saveImage(ctx, "a.svg", PNG)).rejects.toThrow()
        await expect(saveImage(ctx, "people/mom.png", PNG)).rejects.toThrow("without folders")
    }))

    it("downloads from https URLs only", () => withCtx(async ctx => {
        const dir = unique()
        await expect(saveImageFromUrl(ctx, `${dir}a.png`, "http://example.com/a.png")).rejects.toThrow("https")
        const saved = await saveImageFromUrl(ctx, `${dir}a.png`, "https://example.com/a.png")
        expect(saved.size).toBe(PNG.byteLength)
    }, { fake: () => new Response(PNG) }))

    it("explains when R2 isn't turned on", () => withCtx(async ctx => {
        await expect(saveImage(ctx, "a.png", PNG)).rejects.toThrow("R2")
    }, { files: false }))
})

describe("GET /files", () => {
    it("lets the browser cache images", () => withCtx(async ctx => {
        const dir = unique()
        await saveImage(ctx, `${dir}sun.png`, PNG)
        const headers = await signIn(ctx)
        const response = await app.fetch(new Request(`http://localhost/files/images/${dir}sun.png`, { headers }), { ctx })
        expect(response.status).toBe(200)
        expect(response.headers.get("cache-control")).toContain("private, max-age=86400")
        const etag = response.headers.get("etag")!
        await response.arrayBuffer()
        const again = await app.fetch(new Request(`http://localhost/files/images/${dir}sun.png`, { headers: { ...headers, "If-None-Match": etag } }), { ctx })
        expect(again.status).toBe(304)
    }))

    it("keeps the API out of caches", () => withCtx(async ctx => {
        const response = await app.fetch(new Request("http://localhost/api/v1/status", { headers: await signIn(ctx) }), { ctx })
        expect(response.headers.get("cache-control")).toBe("no-store")
    }))
})
