# Lunch Money MCP on Cloudflare Workers

Hosts this repo's MCP server as a remote MCP endpoint on Cloudflare Workers, behind GitHub sign-in. Only the GitHub logins in `ALLOWED_GITHUB_LOGINS` can get a token, and the Lunch Money API token stays in a Worker secret.

The Worker imports the server straight from `../src`, so changes made in this fork are what gets deployed.

## How it works

- `@cloudflare/workers-oauth-provider` is the OAuth server MCP clients talk to (dynamic client registration, PKCE S256, tokens stored hashed in KV).
- `/authorize` shows an approval page, then sends you to GitHub. The callback refuses any GitHub account whose immutable numeric id is not in `ALLOWED_GITHUB_USER_IDS`, before a token is issued.
- `/mcp` serves the server statelessly with the MCP SDK's `WebStandardStreamableHTTPServerTransport`. No Durable Objects.

`attach_file_to_transaction` reads files from the local disk, so it won't work here. The other 64 tools do.

## Scheduled bank refresh

A cron trigger (`17 */4 * * *`, every 4 hours at minute 17, UTC) asks Lunch Money to fetch the latest data for every synced Plaid account (`POST /plaid_accounts/fetch`). It uses the same `LUNCHMONEY_API_TOKEN` and has no HTTP route, so only Cloudflare's scheduler can start it. Each run logs one line with the HTTP status: queued, skipped (fetched under a minute ago), or failed. Change the schedule in `wrangler.jsonc` under `triggers.crons`.

This keeps working connections fresh. It can't fix a connection that your bank has dropped and that needs you to sign in again. That still has to be done in Lunch Money.

## Security model

The server is meant to be reached only through the Cloudflare MCP portal at `https://mcp.srepollock.dev/mcp`, which requires a Cloudflare Access login limited to the owner's email addresses. Behind that:

- **Redirect URI allowlist.** `ALLOWED_REDIRECT_URIS` holds the only callback a client may register or use: the portal's own `https://mcp.srepollock.dev/servers-callback`. It is enforced at `/register`, `/authorize` (GET and POST), `/callback`, and on every `/mcp` request. That last check means tokens from stale or stray clients stop working as soon as the allowlist no longer covers them. An attacker can't register a client that sends authorization codes anywhere they control, so a phishing link to `/authorize` gets them nothing.
- **Shared callbacks stay off.** Cloudflare Access's tool-sync callback (`oauth-callbacks.cloudflareaccess.com/...`) is used by every Cloudflare account, so it is not allowed by default. Put it in `EXTRA_ALLOWED_REDIRECT_URIS` only while (re)connecting the server in the portal dashboard, then clear it again.
- **Identity.** It checks the numeric GitHub user id (`ALLOWED_GITHUB_USER_IDS`), at sign-in and on every request. Clearing the var locks everyone out.
- **Rate limiting.** A Cloudflare rate-limiting rule on the `srepollock.dev` zone ("Lunch Money MCP OAuth endpoints") blocks an IP for 10 seconds after 20 requests in 10 seconds to `/authorize`, `/callback`, `/token` or `/register`. `/mcp` isn't covered.
- **Errors and logs.** Error pages are generic, and the Worker never logs tokens or Lunch Money data. Never set `LUNCHMONEY_DEBUG` on the deployed Worker: it logs full request and response bodies.

### Re-syncing tools in the portal

After changing the tool list, or if the portal shows the server as needing re-authentication:

1. Set `EXTRA_ALLOWED_REDIRECT_URIS` to `https://oauth-callbacks.cloudflareaccess.com/cdn-cgi/access/outbound-oauth-callback` (dashboard → Worker → Settings → Variables, or `wrangler.jsonc` and push).
2. In Zero Trust → MCP Portals → MCP servers → LunchMoney, re-authenticate or sync.
3. Clear `EXTRA_ALLOWED_REDIRECT_URIS` again.

### If something is compromised

1. Clear `ALLOWED_GITHUB_USER_IDS`. Every token is refused immediately.
2. Delete the `grant:*` and `token:*` keys in the `lunchmoney-mcp-oauth` KV namespace.
3. Rotate `LUNCHMONEY_API_TOKEN` in Lunch Money, then the GitHub client secret and `COOKIE_ENCRYPTION_KEY`.

## Deploy

This repo is connected to Cloudflare Workers Builds, so every push to `main` builds and deploys.

- Root directory: `worker`
- Build command: `cd .. && npm ci && cd worker && yarn install --frozen-lockfile`
- Deploy command: `npx wrangler deploy`

The `OAUTH_KV` namespace id is already in `wrangler.jsonc`. Before the first real use:

1. `wrangler.jsonc` serves the Worker on the custom domain `lunchmoney-mcp.srepollock.dev` (created on deploy; the zone must be in the same Cloudflare account) with `workers.dev` turned off, and `MCP_RESOURCE` points there.
2. Create a GitHub OAuth App (Settings → Developer settings → OAuth Apps):
    - Homepage URL: `https://lunchmoney-mcp.srepollock.dev`
    - Callback URL: `https://lunchmoney-mcp.srepollock.dev/callback`
3. In the Worker's Settings → Variables and Secrets, add these as **Secret**:
    - `GITHUB_CLIENT_SECRET` from the OAuth app (`GITHUB_CLIENT_ID` is a plain var in `wrangler.jsonc`, because `wrangler deploy` replaces dashboard-only vars)
    - `COOKIE_ENCRYPTION_KEY`: any random 32+ byte hex string (`openssl rand -hex 32`)
    - `LUNCHMONEY_API_TOKEN` from https://my.lunchmoney.app/developers

To deploy from your machine instead: `npm ci && cd worker && yarn install && npx wrangler login && yarn deploy`, and set secrets with `npx wrangler secret put <NAME>`.

## Connect Claude

Connect Claude to the portal (`https://mcp.srepollock.dev/mcp`), not to this Worker directly. The Worker refuses clients whose redirect URI isn't the portal's.

## Local dev

Copy `.dev.vars.example` to `.dev.vars` and fill it in. Use a second GitHub OAuth App whose callback is `http://localhost:8788/callback`. Then run `yarn dev`. Local MCP clients use their own redirect URIs, so allow them for that session, e.g. `yarn dev --var ALLOWED_REDIRECT_URIS:http://localhost:6274/oauth/callback --var MCP_RESOURCE:http://localhost:8788/mcp`.
