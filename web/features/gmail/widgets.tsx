import { useQuery } from "@tanstack/react-query"
import { daysBetween } from "../../../shared/time"
import { api, googleConnectUrl } from "../../api/client"
import { localDay } from "../../shell/time"
import type { WidgetDef } from "../../shell/widget"

/** The latest inbox threads (read-only). Each opens in Gmail. */
export function Inbox() {
    const { data } = useQuery({ queryKey: ["gmail", "inbox"], queryFn: api.gmail.inbox, refetchInterval: 60000 })
    if (!data) return null
    if (!data.connected) {
        return <section className="task-inbox">
            <p><a href={googleConnectUrl(["tasks", "calendar", "gmail"])}>Connect Gmail</a> to see recent inbox messages.</p>
        </section>
    }
    if (!data.emails.length) return <section className="task-inbox"><p>Inbox zero.</p></section>
    return <section className="task-list inbox-list"><ul>
        {data.emails.map(email => {
            const days = email.received ? Math.max(0, daysBetween(localDay(new Date(Number(email.received))), localDay())) : undefined
            return <li key={email.id}>
                <a className="task-title inbox-title" href={`https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(email.id)}`} target="_blank" rel="noreferrer">
                    {email.subject}
                </a>
                <span className="task-age" title="Days since received">{days ?? "—"}</span>
            </li>
        })}
    </ul></section>
}

export const gmailWidgets: WidgetDef[] = [
    { id: "gmail.inbox", title: "Inbox", sizes: ["sidebar", "main"], component: Inbox },
]
