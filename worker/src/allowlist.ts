import type { ClientInfo } from "@cloudflare/workers-oauth-provider";

function parseList(value: string | undefined): string[] {
    return (value ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean);
}

/**
 * GitHub numeric user ids are immutable, unlike logins, which can be renamed and re-registered.
 * An empty allowlist denies everyone, so clearing the var works as a kill switch.
 */
export function isAllowedGitHubUser(
    githubId: number | string | undefined,
    allowlist: string | undefined,
): boolean {
    if (githubId === undefined || githubId === "") return false;
    return parseList(allowlist).includes(String(githubId));
}

/**
 * Exact-match redirect URI policy. Only the portal's own per-user callback is allowed by default;
 * shared multi-tenant callbacks (Cloudflare Access's tool-sync callback) are opted into temporarily
 * through EXTRA_ALLOWED_REDIRECT_URIS, because any Cloudflare tenant can use them.
 */
export function allowedRedirectUris(env: {
    ALLOWED_REDIRECT_URIS?: string;
    EXTRA_ALLOWED_REDIRECT_URIS?: string;
}): Set<string> {
    return new Set([
        ...parseList(env.ALLOWED_REDIRECT_URIS),
        ...parseList(env.EXTRA_ALLOWED_REDIRECT_URIS),
    ]);
}

export function areRedirectUrisAllowed(
    uris: unknown,
    allowed: Set<string>,
): boolean {
    return (
        Array.isArray(uris) &&
        uris.length > 0 &&
        uris.every((uri) => typeof uri === "string" && allowed.has(uri))
    );
}

export function isClientAllowed(
    client: ClientInfo | null,
    allowed: Set<string>,
): client is ClientInfo {
    return (
        client !== null && areRedirectUrisAllowed(client.redirectUris, allowed)
    );
}
