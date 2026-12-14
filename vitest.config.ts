import { cloudflareTest } from "@cloudflare/vitest-plugin"
import { defineConfig } from "vitest/config"

// Worker tests run inside the real Workers runtime, with a real Durable Object SQLite per test file.
export default defineConfig({
    plugins: [cloudflareTest({ wrangler: { configPath: "./wrangler.jsonc" } })],
    test: { include: ["worker/**/*.test.ts", "shared/**/*.test.ts"] },
})
