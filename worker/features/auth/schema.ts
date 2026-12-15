import { z } from "zod"

export const AuthStatus = z.object({
    signedIn: z.boolean(),
    /** False until the first passkey is registered: the web app then shows setup instead of sign-in. */
    hasPasskeys: z.boolean(),
    /** Whether creating the first passkey needs GALE_SETUP_TOKEN (always, except on localhost). */
    setupTokenRequired: z.boolean(),
})
export type AuthStatus = z.infer<typeof AuthStatus>

export const RegisterOptionsInput = z.object({
    /** Shown in the passkey list, e.g. "Pixel 9" or "MacBook". */
    name: z.string().trim().min(1, "Give the passkey a name.").max(60),
    /** Needed only for the very first passkey. */
    setupToken: z.string().optional(),
})

/** What the browser returns from navigator.credentials (via @simplewebauthn/browser); checked in depth by the verifier. */
export const CredentialResponse = z.looseObject({
    id: z.string(),
    rawId: z.string(),
    type: z.literal("public-key"),
    response: z.looseObject({ clientDataJSON: z.string() }),
})

export const PasskeySummary = z.object({
    id: z.string(),
    name: z.string(),
    createdAt: z.number(),
    lastUsedAt: z.number().nullable(),
    /** True for the passkey this browser signed in with. */
    current: z.boolean(),
})
export type PasskeySummary = z.infer<typeof PasskeySummary>

/** An agent (MCP client) Felix allowed in, from GET /api/v1/agents (served by worker/oauth.ts). */
export type ConnectedAgent = { id: string; name: string; connectedAt: number }
