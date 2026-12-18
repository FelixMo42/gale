import {
    generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
    type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import { eq, lt } from "drizzle-orm"
import { passkeys, sessions } from "../../db/schema"
import { AppError, type Ctx } from "../../lib/context"
import type { AuthStatus, PasskeySummary } from "./schema"

/**
 * Passkey sign-in. Gale has one user, so there are no accounts: any registered
 * passkey signs in. The first passkey needs GALE_SETUP_TOKEN (except on
 * localhost); after that only a signed-in browser can add more.
 *
 * The relying party is the request's own host, so each host (production, a
 * Preview, localhost) has its own passkeys, and the browser checks the origin.
 */

const DAY = 24 * 60 * 60 * 1000
export const SESSION_DAYS = 180
const CHALLENGE_TTL = 5 * 60 * 1000

export type Session = { tokenHash: string; passkeyId: string }

const isLocal = (origin: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname)

// ---- Status ----

export function authStatus(ctx: Ctx, origin: URL, session: Session | null): AuthStatus {
    return { signedIn: session !== null, hasPasskeys: hasPasskeys(ctx), setupTokenRequired: !isLocal(origin) }
}

const hasPasskeys = (ctx: Ctx) => ctx.db.select({ id: passkeys.id }).from(passkeys).limit(1).get() !== undefined

// ---- Challenges: one-time, short-lived, keyed by the challenge itself ----

type PendingChallenge = { kind: "register" | "login"; expiresAt: number; name?: string }

function rememberChallenge(ctx: Ctx, challenge: string, pending: Omit<PendingChallenge, "expiresAt">) {
    // Drop expired ones so abandoned sign-ins don't pile up.
    for (const { name, value } of ctx.kv.list<PendingChallenge>("auth.challenge.")) {
        if (value.expiresAt < ctx.now().getTime()) ctx.kv.delete(name)
    }
    ctx.kv.set(`auth.challenge.${challenge}`, { ...pending, expiresAt: ctx.now().getTime() + CHALLENGE_TTL })
}

/** Reads the challenge the browser signed, and consumes it if Gale issued it for this kind of ceremony. */
function takeChallenge(ctx: Ctx, clientDataJSON: string, kind: PendingChallenge["kind"]) {
    let challenge: string
    try {
        challenge = (JSON.parse(new TextDecoder().decode(base64urlToBytes(clientDataJSON))) as { challenge: string }).challenge
    } catch {
        throw new AppError("That passkey response couldn’t be read. Try again.", 400)
    }
    const key = `auth.challenge.${challenge}`
    const pending = ctx.kv.get<PendingChallenge>(key)
    ctx.kv.delete(key)
    if (!pending || pending.kind !== kind || pending.expiresAt < ctx.now().getTime()) {
        throw new AppError("That request expired. Try again.", 400)
    }
    return { challenge, pending }
}

// ---- Registration ----

export async function registrationOptions(ctx: Ctx, origin: URL, session: Session | null, input: { name: string; setupToken?: string }) {
    if (!session) {
        if (hasPasskeys(ctx)) throw new AppError("Sign in first to add another passkey.", 401)
        if (!isLocal(origin)) checkSetupToken(ctx, input.setupToken)
    }
    const existing = ctx.db.select({ id: passkeys.id, transports: passkeys.transports }).from(passkeys).all()
    const options = await generateRegistrationOptions({
        rpName: "Gale",
        rpID: origin.hostname,
        userName: "gale",
        userDisplayName: "Gale",
        userID: new TextEncoder().encode("gale"),
        attestationType: "none",
        excludeCredentials: existing.map(p => ({ id: p.id, transports: parseTransports(p.transports) })),
        // Discoverable, so signing in needs no username.
        authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    })
    rememberChallenge(ctx, options.challenge, { kind: "register", name: input.name })
    return options
}

function checkSetupToken(ctx: Ctx, given: string | undefined) {
    const expected = ctx.env.GALE_SETUP_TOKEN
    if (!expected) throw new AppError("Gale isn’t set up for passkeys yet: set the GALE_SETUP_TOKEN secret first.", 503)
    if (!given || !timingSafeEqual(given, expected)) throw new AppError("That setup code isn’t right.", 403)
}

/** Saves the new passkey. Returns a session token when this also signs the browser in (first passkey). */
export async function finishRegistration(ctx: Ctx, origin: URL, session: Session | null, response: RegistrationResponseJSON, userAgent: string) {
    const { challenge, pending } = takeChallenge(ctx, response.response.clientDataJSON, "register")
    // Re-check: the state may have changed since the options were issued.
    if (!session && hasPasskeys(ctx)) throw new AppError("Sign in first to add another passkey.", 401)
    const verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: origin.origin,
        expectedRPID: origin.hostname,
        requireUserVerification: false,
    }).catch(() => null)
    if (!verification?.verified || !verification.registrationInfo) throw new AppError("That passkey couldn’t be verified. Try again.", 400)

    const { credential } = verification.registrationInfo
    ctx.db.insert(passkeys).values({
        id: credential.id,
        publicKey: bytesToBase64url(credential.publicKey),
        counter: credential.counter,
        transports: JSON.stringify(credential.transports ?? []),
        name: pending.name ?? "Passkey",
        createdAt: ctx.now().getTime(),
        lastUsedAt: ctx.now().getTime(),
    }).run()
    return session ? null : await createSession(ctx, credential.id, userAgent)
}

// ---- Sign in ----

export async function loginOptions(ctx: Ctx, origin: URL) {
    if (!hasPasskeys(ctx)) throw new AppError("No passkeys yet. Set one up first.", 409)
    const options = await generateAuthenticationOptions({ rpID: origin.hostname, userVerification: "preferred" })
    rememberChallenge(ctx, options.challenge, { kind: "login" })
    return options
}

export async function finishLogin(ctx: Ctx, origin: URL, response: AuthenticationResponseJSON, userAgent: string) {
    const { challenge } = takeChallenge(ctx, response.response.clientDataJSON, "login")
    const passkey = ctx.db.select().from(passkeys).where(eq(passkeys.id, response.id)).get()
    if (!passkey) throw new AppError("Gale doesn’t know that passkey. It may have been removed.", 401)
    const verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: origin.origin,
        expectedRPID: origin.hostname,
        credential: {
            id: passkey.id,
            publicKey: base64urlToBytes(passkey.publicKey),
            counter: passkey.counter,
            transports: parseTransports(passkey.transports),
        },
        requireUserVerification: false,
    }).catch(() => null)
    if (!verification?.verified) throw new AppError("That passkey couldn’t be verified. Try again.", 401)

    ctx.db.update(passkeys)
        .set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: ctx.now().getTime() })
        .where(eq(passkeys.id, passkey.id)).run()
    return createSession(ctx, passkey.id, userAgent)
}

// ---- Sessions ----

export async function createSession(ctx: Ctx, passkeyId: string, userAgent: string) {
    const token = bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)))
    const now = ctx.now().getTime()
    ctx.db.delete(sessions).where(lt(sessions.expiresAt, now)).run()
    ctx.db.insert(sessions).values({
        tokenHash: await hashToken(token), passkeyId, createdAt: now, expiresAt: now + SESSION_DAYS * DAY, userAgent: userAgent.slice(0, 200),
    }).run()
    return token
}

/** The session for a cookie token, or null. Sessions slide: use keeps them alive. */
export async function findSession(ctx: Ctx, token: string | undefined): Promise<Session | null> {
    if (!token) return null
    const tokenHash = await hashToken(token)
    const session = ctx.db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).get()
    const now = ctx.now().getTime()
    if (!session || session.expiresAt < now) return null
    // Extend at most once a day to avoid a write per request.
    if (session.expiresAt - now < (SESSION_DAYS - 1) * DAY) {
        ctx.db.update(sessions).set({ expiresAt: now + SESSION_DAYS * DAY }).where(eq(sessions.tokenHash, tokenHash)).run()
    }
    return { tokenHash, passkeyId: session.passkeyId }
}

export function endSession(ctx: Ctx, session: Session) {
    ctx.db.delete(sessions).where(eq(sessions.tokenHash, session.tokenHash)).run()
}

// ---- Managing passkeys ----

export function listPasskeys(ctx: Ctx, session: Session): PasskeySummary[] {
    return ctx.db.select().from(passkeys).orderBy(passkeys.createdAt).all().map(p => ({
        id: p.id, name: p.name, createdAt: p.createdAt, lastUsedAt: p.lastUsedAt, current: p.id === session.passkeyId,
    }))
}

/** Removes a passkey and signs out every browser that used it. The last passkey can't be removed. */
export function removePasskey(ctx: Ctx, id: string) {
    const count = ctx.db.select({ id: passkeys.id }).from(passkeys).all().length
    if (!ctx.db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.id, id)).get()) throw new AppError("No such passkey.", 404)
    if (count <= 1) throw new AppError("That’s your only passkey. Add another before removing it.", 409)
    ctx.db.delete(sessions).where(eq(sessions.passkeyId, id)).run()
    ctx.db.delete(passkeys).where(eq(passkeys.id, id)).run()
}

// ---- Helpers ----

export async function hashToken(token: string) {
    return bytesToBase64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))))
}

function timingSafeEqual(a: string, b: string) {
    const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b)
    if (x.length !== y.length) return false
    return crypto.subtle.timingSafeEqual(x, y)
}

const parseTransports = (json: string) => JSON.parse(json) as AuthenticatorTransport[]

export function bytesToBase64url(bytes: Uint8Array) {
    let binary = ""
    for (const byte of bytes) binary += String.fromCharCode(byte)
    return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")
}

export function base64urlToBytes(text: string) {
    const binary = atob(text.replaceAll("-", "+").replaceAll("_", "/") + "===".slice((text.length + 3) % 4))
    return Uint8Array.from(binary, char => char.charCodeAt(0))
}
