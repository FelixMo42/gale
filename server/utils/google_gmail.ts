import { access_token, google_has_scope } from "./google_tasks.ts"
import { get, set } from "./api.ts"

const gmail_scope = "https://www.googleapis.com/auth/gmail.readonly"
const cache_key = "google.gmail.inbox"
export const gmail_connected = () => google_has_scope(gmail_scope)

export type InboxEmail = { id: string; subject: string; received?: string }
export const get_cached_inbox_emails = () => get<InboxEmail[]>(cache_key) ?? []

export async function get_inbox_emails(): Promise<InboxEmail[]> {
    if (!gmail_connected()) return []
    const token = await access_token()
    const headers = { Authorization: `Bearer ${token}` }
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/threads?labelIds=INBOX&maxResults=8", {
        headers, signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw new Error("Unable to load Gmail inbox.")
    const result = await response.json() as { threads?: { id: string }[] }
    const emails = await Promise.all((result.threads ?? []).map(async ({ id }) => {
        const detail = await fetch(`https://gmail.googleapis.com/gmail/v1/users/me/threads/${encodeURIComponent(id)}?format=metadata&metadataHeaders=Subject`, {
            headers, signal: AbortSignal.timeout(15000),
        })
        if (!detail.ok) throw new Error("Unable to load Gmail thread.")
        const thread = await detail.json() as { id: string; messages?: { internalDate?: string; payload?: { headers?: { name: string; value: string }[] } }[] }
        const first_message = thread.messages?.[0]
        const metadata = new Map((first_message?.payload?.headers ?? []).map(header => [header.name.toLowerCase(), header.value]))
        return {
            id: thread.id,
            subject: metadata.get("subject") ?? "(no subject)",
            received: first_message?.internalDate,
        }
    }))
    set(cache_key, emails)
    return emails
}
