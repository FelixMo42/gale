// Secrets are not in wrangler.jsonc, so `wrangler types` can't see them.
// Set them with `wrangler secret put NAME` (production) or in .dev.vars (local).
interface GaleSecrets {
	GOOGLE_CLIENT_ID?: string
	GOOGLE_CLIENT_SECRET?: string
	GOOGLE_REDIRECT_URI?: string
}
interface Env extends GaleSecrets {}
declare namespace Cloudflare {
	interface Env extends GaleSecrets {}
}
