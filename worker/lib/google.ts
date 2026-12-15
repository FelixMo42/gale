import { AppError, bump, type Ctx } from "./context"

/** Google OAuth for Tasks, Calendar and Gmail: one connection, several scopes. */

export const SCOPES = {
    tasks: "https://www.googleapis.com/auth/tasks",
    calendar: "https://www.googleapis.com/auth/calendar.events",
    gmail: "https://www.googleapis.com/auth/gmail.readonly",
} as const
export type ScopeName = keyof typeof SCOPES

const TOKEN_KEY = "google.tasks.tokens"
const PENDING_PREFIX = "google.oauth.pending."
const COOKIE = "gale_google_state"

type Tokens = { access_token: string; refresh_token?: string; expires_at: number; scope?: string }

function config(ctx: Ctx, origin?: string) {
    return {
        client_id: ctx.env.GOOGLE_CLIENT_ID ?? "",
        client_secret: ctx.env.GOOGLE_CLIENT_SECRET ?? "",
        redirect_uri: ctx.env.GOOGLE_REDIRECT_URI || `${origin ?? "http://localhost:5173"}/auth/google/callback`,
    }
}

export function googleStatus(ctx: Ctx) {
    const tokens = ctx.kv.get<Tokens>(TOKEN_KEY)
    const granted = tokens?.scope?.split(" ") ?? []
    return {
        connected: Boolean(tokens?.refresh_token),
        tasks: granted.includes(SCOPES.tasks),
        calendar: granted.includes(SCOPES.calendar),
        gmail: granted.includes(SCOPES.gmail),
    }
}

export function hasScope(ctx: Ctx, name: ScopeName) {
    return googleStatus(ctx)[name]
}

async function exchange(ctx: Ctx, parameters: Record<string, string>, origin?: string): Promise<Tokens> {
    const response = await ctx.fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        body: new URLSearchParams({ ...config(ctx, origin), ...parameters }),
        signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new AppError("Google authorization failed. Please reconnect Google.", 502)
    const result = await response.json() as { access_token: string; refresh_token?: string; expires_in: number; scope?: string }
    return {
        access_token: result.access_token, refresh_token: result.refresh_token,
        expires_at: ctx.now().getTime() + result.expires_in * 1000, scope: result.scope,
    }
}

let refreshing: Promise<Tokens> | undefined

/** A valid access token, refreshing it when it is about to expire. */
export async function accessToken(ctx: Ctx): Promise<string> {
    const tokens = ctx.kv.get<Tokens>(TOKEN_KEY)
    if (!tokens?.refresh_token) throw new AppError("Connect Google to continue.", 403)
    if (tokens.expires_at > ctx.now().getTime() + 60000) return tokens.access_token
    refreshing ??= exchange(ctx, { grant_type: "refresh_token", refresh_token: tokens.refresh_token })
        .then(updated => ctx.kv.set(TOKEN_KEY, {
            ...updated,
            refresh_token: updated.refresh_token ?? tokens.refresh_token,
            scope: updated.scope ?? tokens.scope,
        }))
        .finally(() => { refreshing = undefined })
    return (await refreshing).access_token
}

/** fetch() against a Google API with the user's token. */
export async function googleFetch(ctx: Ctx, url: string | URL, init: RequestInit = {}) {
    const token = await accessToken(ctx)
    const headers = new Headers(init.headers)
    headers.set("Authorization", `Bearer ${token}`)
    return ctx.fetch(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(15000) })
}

function cookie(value: string, maxAge: number, secure: boolean) {
    return `${COOKIE}=${value}; HttpOnly; SameSite=Lax; Path=/auth/google; Max-Age=${maxAge}${secure ? "; Secure" : ""}`
}

function safeReturnPath(target: string | null) {
    return target && target.startsWith("/") && !target.startsWith("//") && !target.includes("\\") ? target : "/"
}

/** GET /auth/google?scopes=tasks,calendar,gmail&return_to=/diary */
export function startGoogleAuth(ctx: Ctx, req: Request): Response {
    const url = new URL(req.url)
    const credentials = config(ctx, url.origin)
    if (!credentials.client_id || !credentials.client_secret) {
        return new Response(
            "Google needs setup first: create a Web application OAuth client in Google Cloud, set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET " +
            `(in .dev.vars locally, or as Worker secrets), and register ${credentials.redirect_uri} as a redirect URI.`,
            { status: 503 },
        )
    }
    for (const { name, value } of ctx.kv.list<{ expires: number }>(PENDING_PREFIX)) {
        if (value.expires < ctx.now().getTime()) ctx.kv.delete(name)
    }
    const state = crypto.randomUUID()
    ctx.kv.set(PENDING_PREFIX + state, { expires: ctx.now().getTime() + 600000, return_to: safeReturnPath(url.searchParams.get("return_to")) })
    const requested = (url.searchParams.get("scopes") ?? "tasks").split(",")
        .filter((name): name is ScopeName => name in SCOPES)
    const scopes = new Set<string>([SCOPES.tasks, ...requested.map(name => SCOPES[name])])
    const google = new URL("https://accounts.google.com/o/oauth2/v2/auth")
    google.search = new URLSearchParams({
        client_id: credentials.client_id, redirect_uri: credentials.redirect_uri,
        response_type: "code", scope: [...scopes].join(" "),
        access_type: "offline", prompt: "consent", state, include_granted_scopes: "true",
    }).toString()
    return new Response(null, {
        status: 302,
        headers: { Location: google.toString(), "Set-Cookie": cookie(state, 600, url.protocol === "https:"), "Cache-Control": "no-store" },
    })
}

/** GET /auth/google/callback */
export async function finishGoogleAuth(ctx: Ctx, req: Request): Promise<Response> {
    const url = new URL(req.url)
    const state = url.searchParams.get("state") ?? ""
    const browserState = req.headers.get("cookie")?.split(";").map(part => part.trim())
        .find(part => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)
    const saved = state ? ctx.kv.get<{ expires: number; return_to: string }>(PENDING_PREFIX + state) : undefined
    if (!saved || saved.expires < ctx.now().getTime() || browserState !== state) {
        return new Response("Google connection expired. Please try connecting again.", { status: 400 })
    }
    ctx.kv.delete(PENDING_PREFIX + state)
    const headers = { "Set-Cookie": cookie("", 0, url.protocol === "https:"), "Cache-Control": "no-store" }
    const code = url.searchParams.get("code")
    if (!code || url.searchParams.has("error")) {
        return new Response("Google access was not granted. You can try connecting again.", { status: 400, headers })
    }
    try {
        const tokens = await exchange(ctx, { grant_type: "authorization_code", code }, url.origin)
        if (!tokens.refresh_token) throw new Error("Missing refresh token")
        ctx.kv.set(TOKEN_KEY, tokens)
        // A new account invalidates everything cached from the old one.
        bump(ctx, "google.connection")
        bump(ctx, "tasks")
        bump(ctx, "calendar")
        ctx.kv.set("google.tasks.cache", [])
        ctx.kv.set("google.calendar.cache", {})
        ctx.kv.set("google.gmail.inbox", [])
        return new Response(null, { status: 302, headers: { ...headers, Location: saved.return_to } })
    } catch {
        return new Response("Could not connect Google. Please try again.", { status: 502, headers })
    }
}
