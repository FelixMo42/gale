import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { api } from "../../api/client"
import type { WidgetDef } from "../../shell/widget"
import { addPasskey, deviceName, passkeyError } from "./passkeys"

const date = (ms: number | null) => ms ? new Date(ms).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "never"

/** Lists passkeys, adds one for this device, removes others, signs out. */
function Passkeys() {
    const client = useQueryClient()
    const { data } = useQuery({ queryKey: ["passkeys"], queryFn: api.auth.passkeys })
    const [error, setError] = useState<string | null>(null)
    const refresh = () => client.invalidateQueries({ queryKey: ["passkeys"] })
    const add = useMutation({
        mutationFn: () => addPasskey(deviceName()),
        onMutate: () => setError(null),
        onSuccess: refresh,
        onError: caught => setError(passkeyError(caught)),
    })
    const remove = useMutation({
        mutationFn: api.auth.removePasskey,
        onSuccess: refresh,
        onError: caught => setError(passkeyError(caught)),
    })
    const signOut = useMutation({ mutationFn: api.auth.logout, onSuccess: () => client.invalidateQueries() })

    return <div className="passkeys">
        <ul>
            {data?.passkeys.map(passkey => <li key={passkey.id}>
                <span>{passkey.name}{passkey.current && " (this browser)"}</span>
                <small>added {date(passkey.createdAt)}, last used {date(passkey.lastUsedAt)}</small>
                {data.passkeys.length > 1 && <button type="button" onClick={() => {
                    if (confirm(`Remove “${passkey.name}”? Browsers signed in with it will be signed out.`)) remove.mutate(passkey.id)
                }}>Remove</button>}
            </li>)}
        </ul>
        <div className="form-actions">
            <button type="button" onClick={() => add.mutate()} disabled={add.isPending}>Add a passkey on this device</button>
            <button type="button" onClick={() => signOut.mutate()}>Sign out</button>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
    </div>
}

export const authWidgets: WidgetDef[] = [
    { id: "auth.passkeys", title: "Passkeys", sizes: ["main", "sidebar"], component: Passkeys },
]
