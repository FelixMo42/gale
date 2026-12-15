import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server"
import { Hono, type Context } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { createMiddleware } from "hono/factory"
import { validate, type AppEnv } from "../../lib/hono"
import { CredentialResponse, RegisterOptionsInput } from "./schema"
import {
    authStatus, endSession, findSession, finishLogin, finishRegistration, listPasskeys, loginOptions,
    registrationOptions, removePasskey, SESSION_DAYS,
} from "./service"

export const SESSION_COOKIE = "gale_session"

const origin = (c: Context<AppEnv>) => new URL(c.req.url)

/** Loads the session from the cookie into c.var.session (null when signed out). */
export const loadSession = createMiddleware<AppEnv>(async (c, next) => {
    c.set("session", await findSession(c.env.ctx, getCookie(c, SESSION_COOKIE)))
    await next()
})

/** Refuses the request unless the browser is signed in. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
    if (!c.var.session) return c.json({ error: "Sign in to Gale first." }, 401)
    await next()
})

function startSession(c: Context<AppEnv>, token: string) {
    setCookie(c, SESSION_COOKIE, token, {
        httpOnly: true, sameSite: "Lax", path: "/", secure: origin(c).protocol === "https:", maxAge: SESSION_DAYS * 24 * 60 * 60,
    })
}

const userAgent = (c: Context<AppEnv>) => c.req.header("user-agent") ?? ""

/** Mounted at /api/v1/auth. Everything here works signed out, except managing passkeys. */
export const authApi = new Hono<AppEnv>()
    .get("/status", c => c.json(authStatus(c.env.ctx, origin(c), c.var.session)))
    .post("/register/options", validate("json", RegisterOptionsInput), async c =>
        c.json(await registrationOptions(c.env.ctx, origin(c), c.var.session, c.req.valid("json"))))
    .post("/register", validate("json", CredentialResponse), async c => {
        const token = await finishRegistration(c.env.ctx, origin(c), c.var.session,
            c.req.valid("json") as unknown as RegistrationResponseJSON, userAgent(c))
        if (token) startSession(c, token)
        return c.json({ registered: true })
    })
    .post("/login/options", async c => c.json(await loginOptions(c.env.ctx, origin(c))))
    .post("/login", validate("json", CredentialResponse), async c => {
        startSession(c, await finishLogin(c.env.ctx, origin(c), c.req.valid("json") as unknown as AuthenticationResponseJSON, userAgent(c)))
        return c.json({ signedIn: true })
    })
    .post("/logout", c => {
        if (c.var.session) endSession(c.env.ctx, c.var.session)
        deleteCookie(c, SESSION_COOKIE, { path: "/" })
        return c.json({ signedIn: false })
    })
    .get("/passkeys", requireSession, c => c.json({ passkeys: listPasskeys(c.env.ctx, c.var.session!) }))
    .delete("/passkeys/:id", requireSession, c => {
        removePasskey(c.env.ctx, c.req.param("id"))
        return c.json({ removed: true })
    })
