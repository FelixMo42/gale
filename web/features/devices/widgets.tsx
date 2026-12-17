import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState, type FormEvent } from "react"
import { api } from "../../api/client"
import type { LinkedDevice } from "../../../worker/features/devices/schema"
import type { WidgetDef } from "../../shell/widget"

const date = (ms: number | null) => ms ? new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "never"

/** What the Android app reads to link itself: Gale's address and the device token. */
const linkUrl = (device: LinkedDevice) =>
    `gale://link?${new URLSearchParams({ server: window.location.origin, token: device.token })}`

/**
 * Devices that show Gale on a home screen (the Android app's widgets). Linking
 * one makes a read-only token; open the link on the phone, or paste it into the app.
 */
function LinkedDevices() {
    const client = useQueryClient()
    const { data } = useQuery({ queryKey: ["devices"], queryFn: api.devices.list })
    const [name, setName] = useState("")
    const [linked, setLinked] = useState<LinkedDevice | null>(null)
    const [copied, setCopied] = useState(false)
    const refresh = () => client.invalidateQueries({ queryKey: ["devices"] })
    const link = useMutation({
        mutationFn: api.devices.link,
        onSuccess: device => { setLinked(device); setCopied(false); setName(""); refresh() },
    })
    const unlink = useMutation({ mutationFn: api.devices.unlink, onSuccess: refresh })

    const submit = (event: FormEvent) => {
        event.preventDefault()
        link.mutate(name.trim() || "Android phone")
    }
    const copy = async (text: string) => {
        await navigator.clipboard.writeText(text)
        setCopied(true)
    }

    return <div className="passkeys devices">
        <p><small>Home screen widgets on your phone read Gale with their own read-only link.
            Install the Gale Android app, then link it here.</small></p>
        <ul>
            {data?.devices.length === 0 && <li><small>No devices linked yet.</small></li>}
            {data?.devices.map(device => <li key={device.id}>
                <span>{device.name}</span>
                <small>linked {date(device.createdAt)}, last used {date(device.lastUsedAt)}</small>
                <button type="button" disabled={unlink.isPending} onClick={() => {
                    if (confirm(`Unlink “${device.name}”? Its widgets will stop updating.`)) unlink.mutate(device.id)
                }}>Unlink</button>
            </li>)}
        </ul>
        {linked
            ? <div className="device-link">
                <p><small>Open this link on the phone, or copy it and paste it into the Gale app. It’s shown only once,
                    and it lets anyone who has it see today’s calendar, tasks and habits.</small></p>
                <code>{linkUrl(linked)}</code>
                <div className="form-actions">
                    <a className="button" href={linkUrl(linked)}>Open in the Gale app</a>
                    <button type="button" onClick={() => copy(linkUrl(linked))}>{copied ? "Copied" : "Copy link"}</button>
                    <button type="button" onClick={() => setLinked(null)}>Done</button>
                </div>
            </div>
            : <form className="form-actions" onSubmit={submit}>
                <input value={name} onChange={event => setName(event.target.value)} placeholder="Device name, like Pixel" maxLength={100} />
                <button type="submit" disabled={link.isPending}>Link a device</button>
            </form>}
        {(link.error ?? unlink.error) && <p className="error" role="alert">{(link.error ?? unlink.error)!.message}</p>}
    </div>
}

export const devicesWidgets: WidgetDef[] = [
    { id: "devices.linked", title: "Phone widgets", sizes: ["main", "sidebar"], component: LinkedDevices },
]
