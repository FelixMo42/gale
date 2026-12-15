import { type Ctx } from "../../lib/context"
import { googleFetch, hasScope } from "../../lib/google"
import type { InboxEmail, InboxResponse } from "./schema"

const CACHE = "google.gmail.inbox"
const API = "https://gmail.googleapis.com/gmail/v1/users/me"

export async function fetchInbox(ctx: Ctx, limit = 8): Promise<InboxEmail[]> {
    const response = await googleFetch(ctx, `${API}/threads?labelIds=INBOX&maxResults=${limit}`)
    if (!response.ok) throw new Error("Unable to load Gmail inbox.")
    const result = await response.json() as { threads?: { id: string }[] }
    // A thread's subject and start never change, so only threads new since last time need a second call.
    const known = new Map((ctx.kv.get<InboxEmail[]>(CACHE) ?? []).map(email => [email.id, email]))
    return Promise.all((result.threads ?? []).map(async ({ id }) => {
        const saved = known.get(id)
        if (saved) return saved
        const detail = await googleFetch(ctx, `${API}/threads/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject`)
        if (!detail.ok) throw new Error("Unable to load Gmail thread.")
        const thread = await detail.json() as { id: string; messages?: { internalDate?: string; payload?: { headers?: { name: string; value: string }[] } }[] }
        const first = thread.messages?.[0]
        const headers = new Map((first?.payload?.headers ?? []).map(header => [header.name.toLowerCase(), header.value]))
        return { id: thread.id, subject: headers.get("subject") ?? "(no subject)", received: first?.internalDate }
    }))
}

/** Latest inbox threads (read-only), falling back to the saved copy on failure. */
export async function getInbox(ctx: Ctx): Promise<InboxResponse> {
    if (!hasScope(ctx, "gmail")) return { connected: false, emails: [] }
    try {
        return { connected: true, emails: ctx.kv.set(CACHE, await fetchInbox(ctx)) }
    } catch (error) {
        return { connected: true, emails: ctx.kv.get<InboxEmail[]>(CACHE) ?? [], error: error instanceof Error ? error.message : "Unable to load Gmail inbox." }
    }
}
