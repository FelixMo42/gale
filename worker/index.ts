import { exports } from "cloudflare:workers"

import { GaleStore } from "./store"

export { GaleStore }

/** The single instance that holds all of Gale's data. */
export function store(): DurableObjectStub<GaleStore> {
    return exports.GaleStore.getByName("gale")
}

export default {
    // Only /api/*, /auth/* and /files/* reach this Worker (see runWorkerFirst
    // in cloudflare.config.ts); everything else is the web app from static assets.
    fetch(request) {
        return store().fetch(request)
    },
} satisfies ExportedHandler<Env>
