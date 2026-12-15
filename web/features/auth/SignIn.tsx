import { useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import type { AuthStatus } from "../../../worker/features/auth/schema"
import { addPasskey, deviceName, passkeyError, signInWithPasskey } from "./passkeys"

/** Shown instead of Gale while signed out: sign in with a passkey, or create the first one. */
export function SignIn({ status }: { status: AuthStatus }) {
    const client = useQueryClient()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [setupToken, setSetupToken] = useState("")
    const setup = !status.hasPasskeys

    async function run(action: () => Promise<void>) {
        setBusy(true)
        setError(null)
        try {
            await action()
            await client.invalidateQueries()
        } catch (caught) {
            setError(passkeyError(caught))
        } finally {
            setBusy(false)
        }
    }

    return <main className="sign-in">
        <h1>Gale</h1>
        {new URLSearchParams(window.location.search).get("next")?.startsWith("/authorize?") && <p>Sign in to connect an app to Gale.</p>}
        {setup ? <form onSubmit={event => { event.preventDefault(); void run(() => addPasskey(deviceName(), setupToken || undefined)) }}>
            <p>Create a passkey on this device to finish setting up Gale. You’ll use it to sign in from now on.</p>
            {status.setupTokenRequired && <label>
                Setup code
                <input type="password" autoComplete="off" value={setupToken} onChange={event => setSetupToken(event.target.value)} required />
                <small>The <code>GALE_SETUP_TOKEN</code> secret you set on the Worker.</small>
            </label>}
            <button type="submit" disabled={busy}>Create passkey</button>
        </form> : <form onSubmit={event => { event.preventDefault(); void run(signInWithPasskey) }}>
            <button type="submit" disabled={busy} autoFocus>Sign in with passkey</button>
        </form>}
        {error && <p className="error" role="alert">{error}</p>}
    </main>
}
