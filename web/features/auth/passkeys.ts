import { startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser"
import { api, ApiError } from "../../api/client"

/** Creates a passkey on this device and saves it in Gale. Signs in when it's the first one. */
export async function addPasskey(name: string, setupToken?: string) {
    const optionsJSON = await api.auth.registerOptions(name, setupToken)
    await api.auth.register(await startRegistration({ optionsJSON }))
}

export async function signInWithPasskey() {
    const optionsJSON = await api.auth.loginOptions()
    await api.auth.login(await startAuthentication({ optionsJSON }))
}

/** A message for the person, or null when they just cancelled the passkey prompt. */
export function passkeyError(error: unknown): string | null {
    if (error instanceof ApiError) return error.message
    if (error instanceof WebAuthnError) {
        if (error.code === "ERROR_CEREMONY_ABORTED" || error.name === "NotAllowedError") return null
        if (error.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") return "This device already has a Gale passkey."
        return error.message
    }
    if (error instanceof Error && error.name === "NotAllowedError") return null
    return "That didn’t work. Try again."
}

/** A default name for a new passkey, from the browser's platform. */
export function deviceName() {
    const ua = navigator.userAgent
    if (/Android/i.test(ua)) return "Android phone"
    if (/Mac/i.test(ua)) return "Mac"
    if (/Windows/i.test(ua)) return "Windows PC"
    if (/Linux/i.test(ua)) return "Linux PC"
    return "Passkey"
}
