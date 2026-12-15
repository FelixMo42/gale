import { OAuthProvider, type OAuthHelpers } from "@cloudflare/workers-oauth-provider"
import { exports } from "cloudflare:workers"
import type { Agent } from "./lib/mcp"
import { agentsApi, asAgent, authorize, withoutAgentHeader } from "./oauth"
import { GaleStore } from "./store"

export { GaleStore }

/** The single instance that holds all of Gale's data. */
export function store(): DurableObjectStub<GaleStore> {
    return exports.GaleStore.getByName("gale")
}

/**
 * Requests for the web app's files never get here (see runWorkerFirst in
 * cloudflare.config.ts). Everything else goes to the Durable Object, except
 * the OAuth endpoints agents use to connect, which this Worker serves.
 */
async function site(request: Request, env: Env & { OAUTH_PROVIDER?: OAuthHelpers }): Promise<Response> {
    const path = new URL(request.url).pathname
    request = withoutAgentHeader(request)
    if (env.OAUTH_PROVIDER && path === "/authorize") return authorize(request, env.OAUTH_PROVIDER, store())
    if (env.OAUTH_PROVIDER && (path === "/api/v1/agents" || path.startsWith("/api/v1/agents/"))) return agentsApi(request, env.OAUTH_PROVIDER, store())
    return store().fetch(request)
}

/**
 * OAuth for agents (MCP clients). The provider needs the server's own https
 * URL, so there is one per origin (production, each Preview). Plain-http local
 * dev has no MCP; the web app works as usual.
 */
const providers = new Map<string, OAuthProvider<Env>>()
function oauthFor(origin: string) {
    let provider = providers.get(origin)
    if (!provider) {
        provider = new OAuthProvider<Env>({
            apiRoute: "/mcp",
            apiHandler: { fetch: (request, _env, ctx) => store().fetch(asAgent(request, ctx.props as Agent)) },
            defaultHandler: { fetch: (request, env) => site(request, env) },
            authorizeEndpoint: "/authorize",
            tokenEndpoint: "/oauth/token",
            clientRegistrationEndpoint: "/oauth/register",
            scopesSupported: ["gale"],
            resourceMetadata: { resource: `${origin}/mcp`, resource_name: "Gale" },
            // Agents stay connected while used at least every 90 days; revoke in /settings.
            refreshTokenTTL: undefined,
            refreshTokenIdleTTL: 90 * 24 * 60 * 60,
        })
        providers.set(origin, provider)
    }
    return provider
}

const worker: ExportedHandler<Env> = {
    fetch(request, env, ctx): Promise<Response> {
        const url = new URL(request.url)
        if (url.protocol !== "https:") return site(request, env)
        return oauthFor(url.origin).fetch(request, env, ctx)
    },
}
export default worker
