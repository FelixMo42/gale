import { createAsyncStoragePersister } from "@tanstack/query-async-storage-persister"
import { QueryClient } from "@tanstack/react-query"
import { PersistQueryClientProvider } from "@tanstack/react-query-persist-client"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "./App"
import "./styles.css"
import "./shell/update"

const DAY = 24 * 60 * 60 * 1000

const queryClient = new QueryClient({
    // Kept a day so the saved copy below survives between visits.
    defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true, gcTime: DAY } },
})

/**
 * Dashboard data saved on this device, so a page load draws the last known
 * tasks, calendar, inbox and habits at once and then refreshes them from the
 * Worker. Notes are left out: the editor must never start from an old copy.
 */
const PERSISTED = new Set(["auth", "layout", "tasks", "calendar", "gmail", "habits", "events"])
const persister = createAsyncStoragePersister({ storage: window.localStorage, key: "gale.queries" })

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <PersistQueryClientProvider
            client={queryClient}
            persistOptions={{
                persister,
                maxAge: DAY,
                // Bump when a persisted response's shape changes.
                buster: "1",
                dehydrateOptions: { shouldDehydrateQuery: query => query.state.status === "success" && PERSISTED.has(String(query.queryKey[0])) },
            }}
        >
            <App />
        </PersistQueryClientProvider>
    </StrictMode>,
)
