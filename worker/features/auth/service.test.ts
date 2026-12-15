import { describe, expect, it } from "vitest"
import { app } from "../../app"
import type { Ctx } from "../../lib/context"
import { TestAuthenticator } from "../../test/authenticator"
import { setNow, signIn, withCtx } from "../../test/helpers"
import { SESSION_COOKIE } from "./api"

const LOCAL = "http://localhost:5173"
const PROD = "https://gale.example.com"

/** Calls the app like a browser on `origin`, keeping cookies in `jar`. */
function browser(ctx: Ctx, origin: string) {
    const jar: Record<string, string> = {}
    const call = async (method: string, path: string, body?: unknown) => {
        const response = await app.request(`${origin}${path}`, {
            method,
            headers: {
                ...(body === undefined ? {} : { "Content-Type": "application/json" }),
                Origin: origin,
                Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; "),
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        }, { ctx })
        for (const cookie of response.headers.getSetCookie()) {
            const [pair] = cookie.split(";")
            const [name, value] = pair!.split("=")
            if (value) jar[name!] = value
            else delete jar[name!]
        }
        return { status: response.status, json: await response.json() as any }
    }
    return { call, jar }
}

async function register(b: ReturnType<typeof browser>, key: TestAuthenticator, origin: string, input: object) {
    const options = await b.call("POST", "/api/v1/auth/register/options", input)
    if (options.status !== 200) return options
    return b.call("POST", "/api/v1/auth/register", await key.register(options.json, origin))
}

async function login(b: ReturnType<typeof browser>, key: TestAuthenticator, origin: string) {
    const options = await b.call("POST", "/api/v1/auth/login/options")
    return b.call("POST", "/api/v1/auth/login", await key.login(options.json, origin))
}

describe("passkey auth", () => {
    it("locks the API until a passkey signs in, then keeps the browser signed in", async () => {
        await withCtx(async ctx => {
            const b = browser(ctx, LOCAL)
            expect((await b.call("GET", "/api/v1/notes")).status).toBe(401)
            expect((await b.call("GET", "/api/v1/auth/status")).json).toEqual({ signedIn: false, hasPasskeys: false, setupTokenRequired: false })

            // On localhost the first passkey needs no setup code, and creating it signs in.
            const key = await TestAuthenticator.create()
            expect((await register(b, key, LOCAL, { name: "Laptop" })).status).toBe(200)
            expect(b.jar[SESSION_COOKIE]).toBeTruthy()
            expect((await b.call("GET", "/api/v1/notes")).status).toBe(200)

            // Sign out, then back in with the same passkey from a fresh browser.
            expect((await b.call("POST", "/api/v1/auth/logout")).status).toBe(200)
            expect((await b.call("GET", "/api/v1/notes")).status).toBe(401)
            const other = browser(ctx, LOCAL)
            expect((await login(other, key, LOCAL)).status).toBe(200)
            expect((await other.call("GET", "/api/v1/auth/status")).json).toMatchObject({ signedIn: true, hasPasskeys: true })
            expect((await other.call("GET", "/api/v1/auth/passkeys")).json.passkeys).toMatchObject([{ id: key.id, name: "Laptop", current: true }])
        })
    })

    it("needs the setup code for the first passkey away from localhost", async () => {
        await withCtx(async ctx => {
            const b = browser(ctx, PROD)
            const key = await TestAuthenticator.create()
            expect((await register(b, key, PROD, { name: "Phone" })).status).toBe(503)
            ctx.env.GALE_SETUP_TOKEN = "correct horse"
            expect((await register(b, key, PROD, { name: "Phone" })).status).toBe(403)
            expect((await register(b, key, PROD, { name: "Phone", setupToken: "wrong" })).status).toBe(403)
            expect((await register(b, key, PROD, { name: "Phone", setupToken: "correct horse" })).status).toBe(200)

            // Once a passkey exists, the setup code is useless: only a signed-in browser adds more.
            const stranger = browser(ctx, PROD)
            const strangerKey = await TestAuthenticator.create()
            expect((await register(stranger, strangerKey, PROD, { name: "Mine", setupToken: "correct horse" })).status).toBe(401)
            expect((await login(stranger, strangerKey, PROD)).status).toBe(401)

            const second = await TestAuthenticator.create()
            expect((await register(b, second, PROD, { name: "Laptop" })).status).toBe(200)
            expect((await login(browser(ctx, PROD), second, PROD)).status).toBe(200)
        })
    })

    it("rejects replayed challenges, other origins and expired challenges", async () => {
        await withCtx(async ctx => {
            const b = browser(ctx, LOCAL)
            const key = await TestAuthenticator.create()
            await register(b, key, LOCAL, { name: "Laptop" })

            const options = (await b.call("POST", "/api/v1/auth/login/options")).json
            const response = await key.login(options, LOCAL)
            expect((await b.call("POST", "/api/v1/auth/login", response)).status).toBe(200)
            expect((await b.call("POST", "/api/v1/auth/login", response)).status).toBe(400) // replay

            const phished = (await b.call("POST", "/api/v1/auth/login/options")).json
            expect((await b.call("POST", "/api/v1/auth/login", await key.login(phished, "https://evil.example"))).status).toBe(401)

            const late = (await b.call("POST", "/api/v1/auth/login/options")).json
            setNow(ctx, "2026-12-14T20:06:00Z")
            expect((await b.call("POST", "/api/v1/auth/login", await key.login(late, LOCAL))).status).toBe(400)
        })
    })

    it("expires sessions after 180 days without use, and sliding keeps active ones", async () => {
        await withCtx(async ctx => {
            const cookie = await signIn(ctx)
            const get = async () => (await app.request("http://localhost/api/v1/notes", { headers: cookie }, { ctx })).status
            setNow(ctx, "2027-06-01T20:00:00Z") // 169 days later: still valid, and extended
            expect(await get()).toBe(200)
            setNow(ctx, "2027-11-01T20:00:00Z") // 153 days after the last use
            expect(await get()).toBe(200)
            setNow(ctx, "2028-06-01T20:00:00Z") // 213 days idle
            expect(await get()).toBe(401)
        })
    })

    it("won't remove the last passkey, and removing one signs out its browsers", async () => {
        await withCtx(async ctx => {
            const b = browser(ctx, LOCAL)
            const first = await TestAuthenticator.create(), second = await TestAuthenticator.create()
            await register(b, first, LOCAL, { name: "One" })
            expect((await b.call("DELETE", `/api/v1/auth/passkeys/${first.id}`)).status).toBe(409)
            await register(b, second, LOCAL, { name: "Two" })

            const other = browser(ctx, LOCAL)
            await login(other, second, LOCAL)
            expect((await b.call("DELETE", `/api/v1/auth/passkeys/${second.id}`)).status).toBe(200)
            expect((await other.call("GET", "/api/v1/notes")).status).toBe(401)
            expect((await b.call("GET", "/api/v1/notes")).status).toBe(200)
        })
    })
})
