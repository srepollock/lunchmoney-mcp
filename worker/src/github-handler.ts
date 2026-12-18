import { env } from "cloudflare:workers";
import type {
    AuthRequest,
    ClientInfo,
    OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import {
    allowedRedirectUris,
    isAllowedGitHubUser,
    isClientAllowed,
} from "./allowlist";
import {
    fetchUpstreamAuthToken,
    getUpstreamAuthorizeUrl,
    type Props,
} from "./utils";
import {
    addApprovedClient,
    bindStateToSession,
    createOAuthState,
    generateCSRFProtection,
    isClientApproved,
    OAuthError,
    renderApprovalDialog,
    validateCSRFToken,
    validateOAuthState,
} from "./workers-oauth-utils";

const app = new Hono<{ Bindings: Env & { OAUTH_PROVIDER: OAuthHelpers } }>();

async function lookupAllowedClient(
    helpers: OAuthHelpers,
    clientId: string | undefined,
): Promise<ClientInfo | null> {
    if (!clientId) return null;
    const client = await helpers.lookupClient(clientId);
    return isClientAllowed(client, allowedRedirectUris(env)) ? client : null;
}

app.get("/authorize", async (c) => {
    let oauthReqInfo: AuthRequest;
    try {
        oauthReqInfo = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
    } catch {
        return c.text("Invalid authorization request", 400);
    }
    const { clientId } = oauthReqInfo;
    const client = await lookupAllowedClient(c.env.OAUTH_PROVIDER, clientId);
    if (!client) {
        return c.text("This client is not allowed to use this server.", 403);
    }

    // Check if client is already approved
    if (
        await isClientApproved(c.req.raw, clientId, env.COOKIE_ENCRYPTION_KEY)
    ) {
        // Skip approval dialog but still create secure state and bind to session
        const { stateToken } = await createOAuthState(
            oauthReqInfo,
            c.env.OAUTH_KV,
        );
        const { setCookie: sessionBindingCookie } =
            await bindStateToSession(stateToken);
        return redirectToGithub(c.req.raw, stateToken, [sessionBindingCookie]);
    }

    // Generate CSRF protection for the approval form
    const { token: csrfToken, setCookie } = generateCSRFProtection();

    return renderApprovalDialog(c.req.raw, {
        client,
        csrfToken,
        server: {
            description:
                "Personal Lunch Money MCP server. Sign in with an allowed GitHub account to continue.",
            name: "Lunch Money MCP",
        },
        setCookie,
        state: { oauthReqInfo },
    });
});

app.post("/authorize", async (c) => {
    try {
        // Read form data once
        const formData = await c.req.raw.formData();

        const { clearCookie: clearCsrfCookie } = validateCSRFToken(
            formData,
            c.req.raw,
        );

        // Extract state from form data
        const encodedState = formData.get("state");
        if (!encodedState || typeof encodedState !== "string") {
            return c.text("Missing state in form data", 400);
        }

        let state: { oauthReqInfo?: AuthRequest };
        try {
            state = JSON.parse(atob(encodedState));
        } catch (_e) {
            return c.text("Invalid state data", 400);
        }

        if (
            !state.oauthReqInfo ||
            !(await lookupAllowedClient(
                c.env.OAUTH_PROVIDER,
                state.oauthReqInfo.clientId,
            ))
        ) {
            return c.text(
                "This client is not allowed to use this server.",
                403,
            );
        }

        // Add client to approved list
        const approvedClientCookie = await addApprovedClient(
            c.req.raw,
            state.oauthReqInfo.clientId,
            c.env.COOKIE_ENCRYPTION_KEY,
        );

        // Create OAuth state and bind it to this user's session
        const { stateToken } = await createOAuthState(
            state.oauthReqInfo,
            c.env.OAUTH_KV,
        );
        const { setCookie: sessionBindingCookie } =
            await bindStateToSession(stateToken);

        // Set both cookies: approved client list + session binding
        return redirectToGithub(c.req.raw, stateToken, [
            approvedClientCookie,
            sessionBindingCookie,
            clearCsrfCookie,
        ]);
    } catch (error: unknown) {
        if (error instanceof OAuthError) {
            return error.toResponse();
        }
        console.error("POST /authorize failed");
        return c.text("Internal server error", 500);
    }
});

function redirectToGithub(
    request: Request,
    stateToken: string,
    cookies: string[] = [],
) {
    const headers = new Headers();
    for (const cookie of cookies) {
        if (cookie) headers.append("Set-Cookie", cookie);
    }
    headers.set(
        "Location",
        getUpstreamAuthorizeUrl({
            client_id: env.GITHUB_CLIENT_ID,
            redirect_uri: new URL("/callback", request.url).href,
            scope: "",
            state: stateToken,
            upstream_url: "https://github.com/login/oauth/authorize",
        }),
    );
    return new Response(null, { headers, status: 302 });
}

/**
 * OAuth Callback Endpoint
 *
 * This route handles the callback from GitHub after user authentication.
 * It exchanges the temporary code for an access token, then stores some
 * user metadata & the auth token as part of the 'props' on the token passed
 * down to the client. It ends by redirecting the client back to _its_ callback URL
 *
 * SECURITY: This endpoint validates that the state parameter from GitHub
 * matches both:
 * 1. A valid state token in KV (proves it was created by our server)
 * 2. The __Host-CONSENTED_STATE cookie (proves THIS browser consented to it)
 *
 * This prevents CSRF attacks where an attacker's state token is injected
 * into a victim's OAuth flow.
 */
app.get("/callback", async (c) => {
    // Validate OAuth state with session binding
    // This checks both KV storage AND the session cookie
    let oauthReqInfo: AuthRequest;
    let clearSessionCookie: string;

    try {
        const result = await validateOAuthState(c.req.raw, c.env.OAUTH_KV);
        oauthReqInfo = result.oauthReqInfo;
        clearSessionCookie = result.clearCookie;
    } catch (error: unknown) {
        if (error instanceof OAuthError) {
            return error.toResponse();
        }
        return c.text("Internal server error", 500);
    }

    if (
        !(await lookupAllowedClient(
            c.env.OAUTH_PROVIDER,
            oauthReqInfo.clientId,
        ))
    ) {
        return c.text("This client is not allowed to use this server.", 403);
    }

    // Exchange the code for an access token
    const [accessToken, errResponse] = await fetchUpstreamAuthToken({
        client_id: c.env.GITHUB_CLIENT_ID,
        client_secret: c.env.GITHUB_CLIENT_SECRET,
        code: c.req.query("code"),
        redirect_uri: new URL("/callback", c.req.url).href,
        upstream_url: "https://github.com/login/oauth/access_token",
    });
    if (errResponse) return errResponse;

    const userResponse = await fetch("https://api.github.com/user", {
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${accessToken}`,
            "User-Agent": "lunchmoney-mcp-worker",
        },
    });
    if (!userResponse.ok) {
        return c.text("Sign-in failed", 502);
    }
    const { id: githubId, login } = (await userResponse.json()) as {
        id: number;
        login: string;
    };

    if (!isAllowedGitHubUser(githubId, c.env.ALLOWED_GITHUB_USER_IDS)) {
        return c.text(
            "This GitHub account is not allowed to use this server.",
            403,
        );
    }

    const { redirectTo } = await c.env.OAUTH_PROVIDER.completeAuthorization({
        metadata: {
            label: login,
        },
        props: { githubId, login } satisfies Props,
        request: oauthReqInfo,
        scope: oauthReqInfo.scope,
        userId: String(githubId),
    });

    // Clear the session binding cookie (one-time use) by creating response with headers
    const headers = new Headers({ Location: redirectTo });
    if (clearSessionCookie) {
        headers.set("Set-Cookie", clearSessionCookie);
    }

    return new Response(null, {
        status: 302,
        headers,
    });
});

export { app as GitHubHandler };
