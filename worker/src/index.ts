import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createServer } from "../../src/server.js";
import { initializeConfig } from "../../src/config.js";
import lunchmoneyPackage from "../../package.json";
import { isAllowedLogin } from "./allowlist";
import { GitHubHandler } from "./github-handler";
import type { Props } from "./utils";

const apiHandler = {
    async fetch(request: Request, bindings: Env, ctx: ExecutionContext) {
        const props = ctx.props as Props | undefined;
        if (!isAllowedLogin(props?.login, bindings.ALLOWED_GITHUB_LOGINS)) {
            return new Response("Forbidden", { status: 403 });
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
} satisfies ExportedHandler<Env>;

export default new OAuthProvider<Env>({
    apiHandler,
    apiRoute: "/mcp",
    authorizeEndpoint: "/authorize",
    clientRegistrationEndpoint: "/register",
    defaultHandler: GitHubHandler as any,
    tokenEndpoint: "/token",
    resourceMetadata: { resource: env.MCP_RESOURCE },
});
