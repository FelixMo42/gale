import { runInDurableObject } from "cloudflare:test"
import { exports } from "cloudflare:workers"
import { describe, expect, it } from "vitest"
import { openDatabase } from "./db"
import { passkeys } from "./db/schema"
import { SESSION_COOKIE } from "./features/auth/api"
import { bytesToBase64url, createSession } from "./features/auth/service"
import type { Ctx } from "./lib/context"
import { parseMcp } from "./test/mcp"
import type { GaleStore } from "./store"

// The whole agent connection, through the real Worker: register, consent with a
// passkey session, exchange the code (PKCE), call /mcp, then revoke.

const ORIGIN = "https://gale.test"
const REDIRECT = "https://agent.example/callback"
const worker = () => exports.default as { fetch(request: Request): Promise<Response> }
const send = (path: string, init?: RequestInit) => worker().fetch(new Request(ORIGIN + path, { redirect: "manual", ...init }))

/** A passkey session in the real "gale" Durable Object, as a Cookie header value. */
async function sessionCookie() {
    const stub = exports.GaleStore.getByName("gale") as DurableObjectStub<GaleStore>
    const token = await runInDurableObject(stub, (_instance, state) => {
        const db = openDatabase(state.storage)
        db.insert(passkeys).values({ id: "test-passkey", publicKey: "", counter: 0, name: "Test", createdAt: 0 }).onConflictDoNothing().run()
        return createSession({ db, now: () => new Date() } as unknown as Ctx, "test-passkey", "test")
    })
    return `${SESSION_COOKIE}=${token}`
}

/** Cookies a response set, as a Cookie header value. */
const cookiesFrom = (response: Response) => response.headers.getSetCookie().map(c => c.split(";")[0]).join("; ")

const listTools = (token?: string) => send("/mcp", {
    method: "POST",
    headers: {
        "content-type": "application/json", accept: "application/json, text/event-stream",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_today", arguments: {} } }),
})

describe("agent OAuth", () => {
    it("connects an agent Felix approves, and disconnects it", async () => {
        // 1. The agent finds the server and registers itself.
        const meta = await (await send("/.well-known/oauth-protected-resource/mcp")).json() as { resource: string }
        expect(meta.resource).toBe(`${ORIGIN}/mcp`)
        const registered = await send("/oauth/register", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ client_name: "Test agent", redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }),
        })
        expect(registered.status).toBe(201)
        const { client_id } = await registered.json() as { client_id: string }

        // 2. Felix's browser opens /authorize; signed out, it goes to sign-in first.
        const verifier = bytesToBase64url(crypto.getRandomValues(new Uint8Array(32)))
        const challenge = bytesToBase64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))
        const query = new URLSearchParams({
            response_type: "code", client_id, redirect_uri: REDIRECT, state: "xyz", scope: "gale",
            code_challenge: challenge, code_challenge_method: "S256",
        })
        const signedOut = await send(`/authorize?${query}`)
        expect(signedOut.status).toBe(302)
        expect(signedOut.headers.get("location")).toBe(`${ORIGIN}/?next=${encodeURIComponent(`/authorize?${query}`)}`)

        // 3. Signed in, Felix sees the consent page and allows it.
        const cookie = await sessionCookie()
        const consent = await send(`/authorize?${query}`, { headers: { cookie } })
        expect(consent.status).toBe(200)
        const html = await consent.text()
        expect(html).toContain("Connect <b>Test agent</b> to Gale?")
        const handle = html.match(/name="handle" value="([^"]+)"/)![1]!.replace(/&#(\d+);/g, (_, c) => String.fromCharCode(Number(c)))
        const approved = await send("/authorize", {
            method: "POST",
            headers: { cookie: `${cookie}; ${cookiesFrom(consent)}`, "content-type": "application/x-www-form-urlencoded", origin: ORIGIN },
            body: new URLSearchParams({ handle, decision: "allow" }),
        })
        expect(approved.status).toBe(302)
        const back = new URL(approved.headers.get("location")!)
        expect(back.origin + back.pathname).toBe(REDIRECT)
        expect(back.searchParams.get("state")).toBe("xyz")

        // 4. The agent swaps the code for a token and uses the MCP server.
        const tokens = await (await send("/oauth/token", {
            method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: REDIRECT, client_id, code_verifier: verifier }),
        })).json() as { access_token: string; refresh_token: string }
        expect(tokens.refresh_token).toBeTruthy()
        const result = parseMcp(await (await listTools(tokens.access_token)).text())
        expect(JSON.parse(result.content[0].text)).toMatchObject({ you: "Test agent" })

        // 5. It shows up in Settings, and revoking it cuts it off.
        const { agents } = await (await send("/api/v1/agents", { headers: { cookie } })).json() as { agents: { id: string; name: string }[] }
        expect(agents.map(a => a.name)).toEqual(["Test agent"])
        expect((await send(`/api/v1/agents/${agents[0]!.id}`, { method: "DELETE", headers: { cookie, origin: ORIGIN } })).status).toBe(200)
        expect((await listTools(tokens.access_token)).status).toBe(401)
    })

    it("refuses MCP calls without a valid token", async () => {
        expect((await listTools()).status).toBe(401)
        expect((await listTools("made-up")).status).toBe(401)
    })

    it("ignores browsers that claim to be an agent", async () => {
        const cookie = await sessionCookie()
        for (const origin of [ORIGIN, "http://gale.test"]) {
            const response = await worker().fetch(new Request(`${origin}/mcp`, {
                method: "POST",
                headers: { cookie, "x-gale-agent": JSON.stringify({ clientId: "x", clientName: "Spoof" }), "content-type": "application/json" },
                body: "{}",
            }))
            expect(response.status).toBe(401)
        }
    })

    it("keeps agent management behind sign-in", async () => {
        expect((await send("/api/v1/agents")).status).toBe(401)
    })
})
