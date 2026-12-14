export { GaleStore } from "./store"

/** The single instance that holds all of Gale's data. */
export function store(env: Env) {
    return env.STORE.get(env.STORE.idFromName("gale"))
}

export default {
    // Only /api/*, /auth/* and /files/* reach this Worker (see run_worker_first
    // in wrangler.jsonc); everything else is the web app from static assets.
    fetch(request, env) {
        return store(env).fetch(request)
    },
} satisfies ExportedHandler<Env>
