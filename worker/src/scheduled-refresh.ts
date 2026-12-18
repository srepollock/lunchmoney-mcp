import { api } from "../../src/api.js";
import { initializeConfig } from "../../src/config.js";

export type RefreshOutcome = "queued" | "too-early" | "failed";

/**
 * Asks Lunch Money to fetch the latest data for every eligible Plaid account. It runs on the Worker's
 * cron trigger only: there is no HTTP route for it, so nothing outside Cloudflare can start one.
 * Logs the HTTP status alone, never the response body, so no account data reaches Workers Logs.
 */
export async function refreshPlaidAccounts(
    lunchmoneyApiToken: string,
): Promise<RefreshOutcome> {
    initializeConfig(lunchmoneyApiToken);
    let response: Response;
    try {
        response = await api.post("/plaid_accounts/fetch");
    } catch {
        console.error("Plaid refresh failed: Lunch Money API unreachable");
        return "failed";
    }

    if (response.status === 425) {
        console.log(
            "Plaid refresh skipped: accounts were fetched under a minute ago (425)",
        );
        return "too-early";
    }
    if (!response.ok) {
        console.error(`Plaid refresh failed with HTTP ${response.status}`);
        return "failed";
    }
    console.log(`Plaid refresh queued (HTTP ${response.status})`);
    return "queued";
}
