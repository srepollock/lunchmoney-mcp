# Lunch Money MCP on Cloudflare Workers

Hosts this repo's MCP server as a remote MCP endpoint on Cloudflare Workers, behind GitHub sign-in. Only the GitHub logins in `ALLOWED_GITHUB_LOGINS` can get a token, and the Lunch Money API token stays in a Worker secret.

The Worker imports the server straight from `../src`, so changes made in this fork are what gets deployed.

## How it works

- `@cloudflare/workers-oauth-provider` is the OAuth server MCP clients talk to (dynamic client registration, PKCE, token storage in KV).
- `/authorize` sends you to GitHub. The callback checks your login against the allowlist and refuses anyone else before a token is issued. Every `/mcp` request checks the allowlist again.
- `/mcp` serves the server statelessly with the MCP SDK's `WebStandardStreamableHTTPServerTransport`. No Durable Objects.

`attach_file_to_transaction` reads files from the local disk, so it won't work here. The other 64 tools do.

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

Claude → Settings → Connectors → Add custom connector, and use `https://lunchmoney-mcp.srepollock.dev/mcp`. Sign in with GitHub when asked.

## Local dev

Copy `.dev.vars.example` to `.dev.vars` and fill it in. Use a second GitHub OAuth App whose callback is `http://localhost:8788/callback`. Then run `yarn dev`.
