// Secrets live in the Cloudflare dashboard, so `wrangler types` can't see them.
type DashboardSecrets = {
    GITHUB_CLIENT_SECRET: string;
    COOKIE_ENCRYPTION_KEY: string;
    LUNCHMONEY_API_TOKEN: string;
};

interface Env extends DashboardSecrets {}

declare namespace Cloudflare {
    interface Env extends DashboardSecrets {}
}
