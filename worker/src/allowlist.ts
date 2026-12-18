export function isAllowedLogin(
    login: string | undefined,
    allowlist: string,
): boolean {
    if (!login) return false;
    const allowed = allowlist
        .split(",")
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean);
    return allowed.includes(login.toLowerCase());
}
