import { bindings, defineConfig, exports } from "cf/config"
import * as entrypoint from "./worker/index" with { type: "cf-worker" }

// Gale's Worker. Only /api/*, /auth/* and /files/* reach worker/index.ts;
// everything else is the React app from the static assets (dist/client).
//
// Secrets (not in this file): GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and
// optionally GOOGLE_REDIRECT_URI. Locally they go in .dev.vars (see
// .dev.vars.example); worker/secrets.d.ts types them.
export default defineConfig({
    worker: {
        name: "gale",
        compatibilityDate: "2026-12-01",
        compatibilityFlags: ["nodejs_compat"],
        entrypoint,
        observability: { enabled: true },
        assets: {
            notFoundHandling: "single-page-application",
            runWorkerFirst: ["/api/*", "/auth/*", "/files/*", "/mcp", "/mcp/*", "/authorize", "/oauth/*", "/.well-known/*"],
        },
        env: {
            TIME_ZONE: bindings.text("America/Los_Angeles"),
            GOOGLE_CALENDAR_ID: bindings.text("primary"),
            // OAuth grants and tokens for agents (MCP clients), managed by @cloudflare/workers-oauth-provider.
            OAUTH_KV: bindings.kv(),
            // Images (event backgrounds, habit tiles, photos): never in git. See worker/features/files.
            FILES: bindings.r2({ name: "gale-files" }),
            // Workers AI: transcribes audio notes in the background (see worker/features/voice).
            // Always remote, even in local dev; tests use a fake (worker/test/helpers.ts).
            AI: bindings.ai(),
        },
        exports: {
            // All of Gale's data lives in one SQLite-backed instance (see worker/store.ts).
            GaleStore: exports.durableObject({ storage: "sqlite" }),
        },
    },
})
