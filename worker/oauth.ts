import { AuthorizationError, type OAuthHelpers } from "@cloudflare/workers-oauth-provider"
import { AGENT_HEADER } from "./app"
import type { Agent } from "./lib/mcp"

/**
 * The parts of OAuth that need the signed-in browser: the consent page agents
 * send Felix to (/authorize), and the list of connected agents in /settings.
 * Tokens, client registration and metadata are handled by the OAuth provider
 * itself (see worker/index.ts).
 */

/** Gale has one user; grants are stored under this id. */
export const USER_ID = "felix"

type Store = { fetch(request: Request): Promise<Response> }

/** Asks the Durable Object whether this browser's session cookie is signed in. */
async function signedIn(store: Store, request: Request) {
    const status = await store.fetch(new Request(new URL("/api/v1/auth/status", request.url), {
        headers: { cookie: request.headers.get("cookie") ?? "" },
    }))
    return status.ok && (await status.json() as { signedIn: boolean }).signedIn
}

export async function authorize(request: Request, oauth: OAuthHelpers, store: Store): Promise<Response> {
    const url = new URL(request.url)
    if (!await signedIn(store, request)) {
        // Sign in first; the web app sends the browser back here afterwards.
        const next = url.pathname + url.search
        return Response.redirect(new URL(`/?next=${encodeURIComponent(next)}`, url).toString(), 302)
    }
    try {
        if (request.method === "POST") {
            const form = await request.formData()
            const handle = String(form.get("handle") ?? "")
            if (form.get("decision") !== "allow") {
                const denied = await oauth.denyConsent(request, handle)
                return redirect(denied.redirectTo, denied.headers)
            }
            const approved = await oauth.approveConsent(request, handle)
            const client = await oauth.lookupClient(approved.request.clientId)
            const agent: Agent = { clientId: approved.request.clientId, clientName: client?.clientName ?? approved.request.clientId }
            const { redirectTo } = await oauth.completeAuthorization({
                request: approved.request, userId: USER_ID, scope: approved.request.scope,
                metadata: { clientName: agent.clientName }, props: agent,
            })
            return redirect(redirectTo, approved.headers)
        }
        const authRequest = await oauth.parseAuthRequest(request)
        const consent = await oauth.describeConsent(authRequest)
        const { handle, headers } = await oauth.beginConsent(authRequest)
        headers.set("Content-Type", "text/html; charset=utf-8")
        headers.set("Cache-Control", "no-store")
        return new Response(consentPage(consent.clientName, consent.redirectHost, consent.redirectIsLoopback, handle), { headers })
    } catch (error) {
        const message = error instanceof AuthorizationError || error instanceof Error ? error.message : "Invalid request."
        return new Response(page("Can’t connect", `<p>${escape(message)}</p><p>Start again from your app.</p>`), {
            status: 400, headers: { "Content-Type": "text/html; charset=utf-8" },
        })
    }
}

function redirect(location: string, headers: Headers) {
    headers.set("Location", location)
    return new Response(null, { status: 302, headers })
}

/** GET /api/v1/agents and DELETE /api/v1/agents/:id: the agents Felix connected, for /settings. */
export async function agentsApi(request: Request, oauth: OAuthHelpers, store: Store): Promise<Response> {
    if (!await signedIn(store, request)) return Response.json({ error: "Sign in to Gale first." }, { status: 401 })
    const url = new URL(request.url)
    const id = url.pathname.match(/^\/api\/v1\/agents\/([^/]+)$/)?.[1]
    if (request.method === "DELETE" && id) {
        const origin = request.headers.get("origin")
        if (origin && origin !== url.origin) return Response.json({ error: "Cross-origin request refused." }, { status: 403 })
        await oauth.revokeGrant(decodeURIComponent(id), USER_ID)
        return Response.json({ revoked: true })
    }
    if (request.method === "GET" && url.pathname === "/api/v1/agents") {
        const grants = []
        let cursor: string | undefined
        do {
            const page = await oauth.listUserGrants(USER_ID, { cursor })
            grants.push(...page.items)
            cursor = page.cursor
        } while (cursor)
        return Response.json({
            agents: grants.map(grant => ({ id: grant.id, name: String(grant.metadata?.clientName ?? grant.clientId), connectedAt: grant.createdAt * 1000 }))
                .sort((a, b) => b.connectedAt - a.connectedAt),
        }, { headers: { "Cache-Control": "no-store" } })
    }
    return Response.json({ error: "Not found." }, { status: 404 })
}

/** Never let a browser claim to be an agent: only the OAuth-checked path sets this header. */
export function withoutAgentHeader(request: Request) {
    if (!request.headers.has(AGENT_HEADER)) return request
    const copy = new Request(request)
    copy.headers.delete(AGENT_HEADER)
    return copy
}

export function asAgent(request: Request, agent: Agent) {
    const copy = new Request(request)
    copy.headers.set(AGENT_HEADER, JSON.stringify({ clientId: agent.clientId, clientName: agent.clientName }))
    return copy
}

const escape = (text: string) => text.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)

function consentPage(clientName: string, redirectHost: string, loopback: boolean, handle: string) {
    return page("Connect to Gale", `
        <h1>Connect <b>${escape(clientName)}</b> to Gale?</h1>
        <p>It will be able to read and change your notes, tasks, calendar, habits and images, and read your inbox.</p>
        <p class="small">After you allow it, you’ll go back to <b>${escape(redirectHost)}</b>.${loopback ? " That’s an app on this computer." : ""}
        You can disconnect it any time in Settings.</p>
        <form method="post">
            <input type="hidden" name="handle" value="${escape(handle)}">
            <button name="decision" value="deny">Cancel</button>
            <button name="decision" value="allow" class="primary" autofocus>Allow</button>
        </form>`)
}

function page(title: string, body: string) {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escape(title)}</title><style>
body{font-family:system-ui,sans-serif;max-width:420px;margin:12vh auto 0;padding:0 20px;color:#222;line-height:1.45}
h1{font-size:1.3em}.small{color:#666;font-size:.9em}form{display:flex;gap:10px;margin-top:24px}
button{flex:1;font:inherit;padding:10px;border-radius:6px;border:1px solid #888;background:#f4f4f4;cursor:pointer}
.primary{background:#222;color:#fff;border-color:#222}</style></head><body>${body}</body></html>`
}
