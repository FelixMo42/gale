import { bytesToBase64url } from "../features/auth/service"

/**
 * A tiny software passkey for tests: ES256, "none" attestation, discoverable.
 * Produces the same JSON that @simplewebauthn/browser hands to the server.
 */
export class TestAuthenticator {
    readonly credentialId = crypto.getRandomValues(new Uint8Array(16))
    private keys!: CryptoKeyPair
    private counter = 0

    static async create() {
        const authenticator = new TestAuthenticator()
        authenticator.keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair
        return authenticator
    }

    get id() { return bytesToBase64url(this.credentialId) }

    async register(options: { challenge: string; rp: { id?: string } }, origin: string) {
        const clientData = json({ type: "webauthn.create", challenge: options.challenge, origin, crossOrigin: false })
        const jwk = await crypto.subtle.exportKey("jwk", this.keys.publicKey) as JsonWebKey
        const coseKey = cbor(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, fromB64url(jwk.x!)], [-3, fromB64url(jwk.y!)]]))
        const attested = concat(new Uint8Array(16), new Uint8Array([0, this.credentialId.length]), this.credentialId, coseKey)
        const authData = concat(await rpIdHash(options.rp.id!), new Uint8Array([0x45]), uint32(this.counter), attested) // UP | UV | AT
        const attestationObject = cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]))
        return {
            id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {},
            response: { clientDataJSON: bytesToBase64url(clientData), attestationObject: bytesToBase64url(attestationObject), transports: ["internal"] },
        }
    }

    async login(options: { challenge: string; rpId?: string }, origin: string) {
        this.counter++
        const clientData = json({ type: "webauthn.get", challenge: options.challenge, origin, crossOrigin: false })
        const authData = concat(await rpIdHash(options.rpId!), new Uint8Array([0x05]), uint32(this.counter)) // UP | UV
        const signed = concat(authData, new Uint8Array(await crypto.subtle.digest("SHA-256", clientData)))
        const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.keys.privateKey, signed))
        return {
            id: this.id, rawId: this.id, type: "public-key", clientExtensionResults: {},
            response: {
                clientDataJSON: bytesToBase64url(clientData), authenticatorData: bytesToBase64url(authData),
                signature: bytesToBase64url(derSignature(raw)), userHandle: bytesToBase64url(new TextEncoder().encode("gale")),
            },
        }
    }
}

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value))
const rpIdHash = async (rpId: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rpId)))
const uint32 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255])
const fromB64url = (text: string) => Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0))

function concat(...parts: Uint8Array[]) {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let offset = 0
    for (const part of parts) { out.set(part, offset); offset += part.length }
    return out
}

/** Minimal CBOR: small ints, negative ints, byte strings, text, maps. */
function cbor(value: unknown): Uint8Array {
    const head = (major: number, n: number) =>
        n < 24 ? new Uint8Array([(major << 5) | n]) : n < 256 ? new Uint8Array([(major << 5) | 24, n]) : new Uint8Array([(major << 5) | 25, n >> 8, n & 255])
    if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value)
    if (value instanceof Uint8Array) return concat(head(2, value.length), value)
    if (typeof value === "string") { const bytes = new TextEncoder().encode(value); return concat(head(3, bytes.length), bytes) }
    if (value instanceof Map) return concat(head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)]))
    throw new Error(`cbor: unsupported ${typeof value}`)
}

/** WebCrypto signs ECDSA as raw r||s; WebAuthn wants ASN.1 DER. */
function derSignature(raw: Uint8Array) {
    const int = (bytes: Uint8Array) => {
        let i = 0
        while (i < bytes.length - 1 && bytes[i] === 0) i++
        let trimmed = bytes.slice(i)
        if (trimmed[0]! & 0x80) trimmed = concat(new Uint8Array([0]), trimmed)
        return concat(new Uint8Array([2, trimmed.length]), trimmed)
    }
    const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)))
    return concat(new Uint8Array([0x30, body.length]), body)
}
