import { env } from "cloudflare:workers";
import OAuthProvider, {
    type OAuthHelpers,
    type OAuthResourceContext,
} from "@cloudflare/workers-oauth-provider";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "../../src/server.js";
import { initializeConfig } from "../../src/config.js";
import lunchmoneyPackage from "../../package.json";
import {
    allowedRedirectUris,
    areRedirectUrisAllowed,
    isAllowedGitHubUser,
    isClientAllowed,
} from "./allowlist";
import { GitHubHandler } from "./github-handler";
import { refreshPlaidAccounts } from "./scheduled-refresh";
import type { Props } from "./utils";

const forbidden = () => new Response("Forbidden", { status: 403 });

const apiHandler = {
    async fetch(
        request: Request,
        bindings: Env & { OAUTH_PROVIDER: OAuthHelpers },
        ctx: OAuthResourceContext<Props>,
    ) {
        if (
            !isAllowedGitHubUser(
                ctx.props?.githubId,
                bindings.ALLOWED_GITHUB_USER_IDS,
            )
        ) {
            return forbidden();
        }
        // Tokens from clients outside the redirect allowlist (old or stray registrations) stop working
        // as soon as the allowlist no longer covers them, without having to delete their grants.
        const clientId = ctx.auth?.clientId;
        const client = clientId
            ? await bindings.OAUTH_PROVIDER.lookupClient(clientId)
            : null;
        if (!isClientAllowed(client, allowedRedirectUris(bindings))) {
            return forbidden();
        }

        initializeConfig(bindings.LUNCHMONEY_API_TOKEN);
        const server = createServer(lunchmoneyPackage.version);
        const transport = new WebStandardStreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
            enableJsonResponse: true,
        });
        await server.connect(transport);
        return transport.handleRequest(request);
    },
};

const oauthProvider = new OAuthProvider<Env>({
    apiHandler: apiHandler as unknown as Required<
        Pick<ExportedHandler<Env>, "fetch">
    >,
    apiRoute: "/mcp",
    authorizeEndpoint: "/authorize",
    clientRegistrationEndpoint: "/register",
    clientRegistrationCallback: ({ clientMetadata }) => {
        if (
            !areRedirectUrisAllowed(
                clientMetadata.redirect_uris,
                allowedRedirectUris(env),
            )
        ) {
            return {
                code: "invalid_redirect_uri",
                description: "redirect_uris are not allowed for this server",
                status: 403,
            };
        }
    },
    defaultHandler: GitHubHandler as any,
    tokenEndpoint: "/token",
    resourceMetadata: { resource: env.MCP_RESOURCE },
});

export default {
    fetch: (request: Request, bindings: Env, ctx: ExecutionContext) =>
        oauthProvider.fetch(request, bindings, ctx),
    async scheduled(_controller: ScheduledController, bindings: Env) {
        await refreshPlaidAccounts(bindings.LUNCHMONEY_API_TOKEN);
    },
} satisfies ExportedHandler<Env>;
