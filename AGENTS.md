# Gale

Rules for anyone (agent or human) working in this repository. `CLAUDE.md` imports this file.

## Workflow

1. **One branch per task.** Start every task on its own branch from the latest `main`,
   named `dev/<task>`, with `<task>` a short kebab-case name for the work
   (for example `dev/mcp-server`, `dev/fix-week-view-dst`). Never commit to `main`:
   it is protected and only changes through pull requests.
2. **Keep the branch green.** Run `npm run check` (typecheck + tests) before every push.
   CI runs the same check on every pull request, and `main` requires it to pass.
3. **Open a pull request when the task is done.** Target `main`. Describe what changed
   and how you checked it (tests, screenshots for UI). Every push to any branch
   (so every pull request) deploys that branch straight to production (https://gale.felix-3a2.workers.dev, real data)
   through Workers Builds, and so does merging to `main`. Felix chose this for speed: he is the
   only user and accepts breakage. So open the PR only once `npm run check` passes, check the
   change live, and remember the last deploy wins: a branch that lacks newer `main` commits
   rolls them back until `main` deploys again, so start from a fresh `main`. Database
   migrations in a branch run against production data as soon as it deploys.
4. **Felix merges.** Don't merge your own pull request unless Felix asked you to. Merged
   branches are deleted automatically, so start the next task from a fresh `main`.
5. **Never deploy to production by hand** (`npm run deploy`, `cf deploy`); pushes do it. Don't change anything
   in the Cloudflare account unless Felix asked for it in so many words. Don't edit the
   Worker through the dashboard or API either: `cf deploy` refuses to overwrite such edits.

Felix's personal dashboard and journal: a diary page (month grid, Google Tasks,
Gmail inbox, habits, Google Calendar week) and Markdown notes.
Single user. Runs on Cloudflare: one Worker, one SQLite-backed Durable Object,
an R2 bucket, and a React PWA served as static assets.

## Commands

```sh
npm run dev         # Vite + Workers runtime on http://localhost:5173 (API and UI together)
npm test            # Vitest inside the Workers runtime (real Durable Object SQLite)
npm run typecheck   # regenerates .cloudflare/types, then tsc for worker, web and node configs
npm run check       # typecheck + test; run before every commit
npm run build       # production build into .cloudflare/output
npm run db:generate # after editing worker/db/schema.ts: writes a new Drizzle migration
```

Local secrets go in `.dev.vars` (copy `.dev.vars.example`). Without them Google
widgets show "Connect" links and everything else works.

## Layout

```
cloudflare.config.ts         Worker config (cf CLI): vars, R2, Durable Object, assets routing
worker/index.ts              Worker entry: OAuth provider for agents, then forwards to the GaleStore DO
worker/oauth.ts              Agent consent page (/authorize) and connected-agents API (/api/v1/agents)
worker/mcp.ts                MCP server at /mcp: lists every feature's tools
worker/store.ts              GaleStore Durable Object: builds Ctx, hands requests to Hono
worker/app.ts                Hono app: mounts each feature's API under /api/v1, Google OAuth, /files
worker/lib/                  context (Ctx, AppError), kv, google (OAuth + fetch), hono helpers, mcp (run, handleMcp)
worker/db/                   Drizzle schema + migrations (applied on DO start)
worker/features/<f>/         schema.ts (zod types shared with web), service.ts (logic),
                             api.ts (Hono routes), tools.ts (MCP tools), service.test.ts
web/shell/                   router, widget types, registry, Screen (renders a layout), search
web/features/<f>/            widgets.ts(x) + components + react-query hooks for feature <f>
web/api/client.ts            typed fetch wrapper for every /api/v1 endpoint
shared/merge.ts              line diff and three-way merge for notes (worker + web)
shared/links.ts              which note a [[link]] means, and where a missing one is created (worker + web)
shared/time.ts               "YYYY-MM-DD" day math and time zone helpers (worker + web)
android/                     native Android app for home screen widgets (Kotlin, Glance); see android/README.md
```

Features: auth (passkeys), tasks, calendar, gmail, habits, journal (notes), files (images in R2), layouts,
devices (read-only tokens for the Android widgets), events (iCalendar feeds merged on the `/events` page).

## How things fit

- **One service per feature, used by every client.** Routes in `api.ts` stay thin:
  validate with zod (`validate()` from `worker/lib/hono.ts`), call the service, return JSON.
  The MCP server (phase 2) will call the same services. Services take `ctx: Ctx` first.
- **Services are synchronous over SQLite** (`ctx.db` Drizzle, `ctx.sql` raw for FTS5) and
  async only for Google. Throw `AppError(message, status)` for client errors.
- **All state is in the one Durable Object** (`getByName("gale")`): `variables` (key/value via
  `ctx.kv`, Google tokens and caches), `notes`, `note_revisions`, and `notes_fts`.
- **Everything needs a passkey sign-in** except `/api/v1/auth/*` (`features/auth`). Sessions are
  an HttpOnly `gale_session` cookie (180 days, sliding); only the token's SHA-256 is stored.
  The first passkey needs the `GALE_SETUP_TOKEN` secret, except on localhost; after that only
  a signed-in browser can add passkeys (at `/settings`). The relying party is the request's
  host, so production, each Preview and localhost have separate passkeys.
- **Agents use MCP at `/mcp`** (Streamable HTTP, stateless). They connect with OAuth
  (`@cloudflare/workers-oauth-provider` in `worker/index.ts`, grants in the `OAUTH_KV` KV namespace,
  which `cf deploy` provisions): dynamic client registration, then Felix approves at `/authorize`
  after a passkey sign-in, and revokes at `/settings`. The Worker checks the bearer token and passes the
  agent to the Durable Object in the `x-gale-agent` header, which it strips from every other request.
  Tools call the same services as the API; `run()` turns an `AppError` into a tool error the agent reads.
  OAuth needs https, so MCP works in production and Previews but not in plain-http local dev.
- **Android widgets use device tokens.** A widget can't sign in with a passkey, so a signed-in browser
  links the phone at `/settings` (`features/devices`): a `gale_dev_…` bearer token, stored hashed as
  `device.<sha-256>` in `variables`, that opens only `GET /api/v1/devices/today` (one summary per refresh).
  The app lives in `android/`; the `android` workflow builds its APK (this cloud setup has no Android SDK).
- **Images live in R2, never in git** (some are photos of people). `.gitignore` ignores every image
  except the app icons. Upload at `/settings`, through `PUT /api/v1/files/images?name=`, or with the
  `upload_image` MCP tool, and refer to them by name (`/files/images/<name>`).
  Gale's own pictures are WebP, at most 1400 px on the long side; convert new ones the same way.
- **The note editor is CodeMirror 6 over plain Markdown** (`web/features/journal`). `markdown.ts` parses a line,
  `editor.ts` turns that into decorations (syntax is hidden except on lines being edited) and `sync.ts` saves.
  The web app sends the text its edit started from (`base_content`), and the Worker merges it with edits made
  meanwhile (`shared/merge.ts`), so an agent and Felix can edit one note at once. To add syntax, extend
  `markdown.ts` and its test; never change the document text just to display it.
- **`[[Wiki links]]` have one rule, in `shared/links.ts`:** the note in the same folder, then that full path,
  then that name in any folder; a link to a missing note creates it in the same folder. The editor, backlinks,
  the note map and the "Not written yet" list all use `linkResolver()`, so change the rule only there.
- **UI is widgets.** A screen (`diary`, `note`, `notes` for notes under `notes/`, `settings`, `events`, `graph`) is a server-stored layout of columns
  of widget ids (`worker/features/layouts/service.ts` has the defaults). A widget gets
  `WidgetProps` (screen, day, month, notePath, size) and fetches its own data.

## Recipes

**Add an endpoint:** add the zod type to `features/<f>/schema.ts`, the logic to `service.ts`
with a test, the route to `api.ts`, and the call to `web/api/client.ts`.

**Add a feature:** create `worker/features/<f>/{schema,service,api}.ts`, mount the api in
`worker/app.ts`, create `web/features/<f>/widgets.tsx` exporting `WidgetDef[]`, and add it to
`web/shell/registry.ts`. To show a widget by default, add its id to `DEFAULT_LAYOUTS`.

**Add an MCP tool:** in `features/<f>/tools.ts`, `server.registerTool(name, { description,
inputSchema: z.object(...), annotations }, args => run(() => service(ctx, ...)))`. Write the description
for an agent that has never seen Gale. Register a new feature's tools in `FEATURES` in `worker/mcp.ts`
and add a case to `worker/mcp.test.ts`.

**Change the database:** edit `worker/db/schema.ts`, run `npm run db:generate`, commit the new
files in `worker/db/migrations/`. Never edit a migration that has shipped. Hand-written SQL
(like FTS5 triggers) goes in a custom migration: `npx drizzle-kit generate --custom --name=<name>`,
with statements separated by `--> statement-breakpoint`.

## Gotchas

- **Time zones.** Workers run in UTC. "Today" is `today(ctx)` in `ctx.timeZone`
  (`TIME_ZONE` var, America/Los_Angeles). Use `shared/time.ts`, never `new Date().getDate()`
  or `toISOString().slice(0, 10)`. In tests the clock is fixed by `withCtx({ now })`.
- **Google scopes** are incremental: tasks, calendar and gmail can be connected separately.
  Check `hasScope()` before calling an API; services fall back to cached data when Google fails.
  While the OAuth consent screen is in "Testing", refresh tokens expire after 7 days.
- **Calendar event ids** must match `/^[0-9a-v]{5,1024}$/` (base32hex).
- **Prefix queries:** use `PREFIX_END` from `worker/db` for `path < prefix + PREFIX_END`.
  Don't type the escape for U+FFFF into source.
- **Tests** use `withCtx` from `worker/test/helpers.ts`: a fresh Durable Object per call, a fake
  `fetch` (unexpected Google calls fail the test) and a fixed clock. API tests need
  `await signIn(ctx)` for a session cookie; `worker/test/authenticator.ts` is a software passkey
  that produces real WebAuthn signatures.
- **Reserved paths:** `/settings`, `/events`, `/graph` and `/diary/*` are screens, so notes can't use them.
- **Images** for event backgrounds and habits are served from R2 (`FILES`, bucket `gale-files`)
  at `/files/images/*`. Local dev and tests use a local bucket.
  Pass `withCtx(fn, { files: false })` to test the "R2 isn't turned on" path.
- **MCP tests:** `worker/mcp.test.ts` calls tools through the Hono app with the agent header;
  `worker/oauth.test.ts` runs the whole OAuth flow through the real Worker (`exports.default`).
- The Cloudflare docs site is reachable through the `cf docs search` command and Context7.
