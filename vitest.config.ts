import { cloudflareTest } from "@cloudflare/vitest-plugin"
import { defineConfig } from "vitest/config"

// Worker tests run inside the real Workers runtime (config from cloudflare.config.ts),
// with a real Durable Object SQLite per test.
export default defineConfig({
    plugins: [
        cloudflareTest({
            config: "./cloudflare.config.ts",
            // Drizzle's generated migrations import the .sql files as text.
            miniflare: { modulesRules: [{ type: "Text", include: ["**/*.sql"] }] },
        }),
    ],
    test: { include: ["worker/**/*.test.ts", "shared/**/*.test.ts", "web/**/*.test.ts"] },
})
