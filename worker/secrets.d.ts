// Secrets are not in cloudflare.config.ts, so `cf workers types` can't see them.
// Set them with `cf workers secrets update` (production) or in .dev.vars (local).
interface GaleSecrets {
	GOOGLE_CLIENT_ID?: string
	GOOGLE_CLIENT_SECRET?: string
	GOOGLE_REDIRECT_URI?: string
	/** Lets the first passkey be created (not needed on localhost). */
	GALE_SETUP_TOKEN?: string
}
interface Env extends GaleSecrets {}
declare namespace Cloudflare {
	interface Env extends GaleSecrets {}
}
