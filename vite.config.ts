import { cloudflare } from "@cloudflare/vite-plugin"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { VitePWA } from "vite-plugin-pwa"

// One dev server for the React app (web/) and the Worker (worker/), with hot reload.
export default defineConfig({
    plugins: [
        react(),
        cloudflare(),
        VitePWA({
            // web/shell/update.ts registers the service worker and decides when to switch versions
            // (not mid-recording), so the new one waits until told to take over.
            registerType: "prompt",
            injectRegister: false,
            manifest: {
                name: "Gale",
                short_name: "Gale",
                description: "Diary, tasks, calendar and journal.",
                start_url: "/",
                display: "standalone",
                background_color: "#ffffff",
                theme_color: "#d3d3d3",
                icons: [
                    { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
                    { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
                ],
                shortcuts: [
                    { name: "Today", url: "/" },
                    { name: "Record audio note", short_name: "Record", url: "/voice?record=1" },
                ],
            },
            workbox: {
                // The app shell works offline; data always comes from the Worker.
                // Pages the Worker serves itself (Google and agent sign-in, images, MCP) must not get the app shell.
                navigateFallbackDenylist: [/^\/api\//, /^\/auth\//, /^\/files\//, /^\/authorize/, /^\/oauth\//, /^\/mcp/, /^\/\.well-known\//],
            },
        }),
    ],
})
