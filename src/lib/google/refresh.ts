import { isInvalidGrant, ReauthorizationRequired } from "./errors";
import { optionalEnv } from "../env";

export const OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/webmasters.readonly",
  "https://www.googleapis.com/auth/analytics.readonly",
];

export function missingScopes(granted: string | null | undefined): string[] {
  const scopes = new Set((granted ?? "").split(" "));
  return OAUTH_SCOPES.filter((scope) => !scopes.has(scope));
}

export type OAuthSecrets = { clientId: string; clientSecret: string; refreshToken: string };
export type Access = { token: string; expiresAt: number; /** Only while the Google app is in Testing mode. */ signInDaysLeft: number | null };

/** The sign-in given as encrypted secrets, on GitHub and Cloudflare. Null when none are set, as on this computer. */
export function oauthSecrets(): OAuthSecrets | null {
  const names = ["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_OAUTH_REFRESH_TOKEN"] as const;
  const missing = names.filter((n) => !optionalEnv(n));
  if (missing.length === names.length) return null;
  if (missing.length) throw new Error(`Set all three sign-in secrets. Missing: ${missing.join(", ")}.`);
  const [clientId, clientSecret, refreshToken] = names.map((n) => optionalEnv(n)!);
  return { clientId, clientSecret, refreshToken };
}

/**
 * Trades the refresh token for a short-lived access token. Uses only fetch, so it runs anywhere, and it
 * stores nothing. Errors name Google's reason and never carry the request, which holds the secrets.
 */
export async function requestAccess({ clientId, clientSecret, refreshToken }: OAuthSecrets, fetcher: typeof fetch = fetch): Promise<Access> {
  const response = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; scope?: string; refresh_token_expires_in?: number; error?: string };
  if (!response.ok || !data.access_token) {
    const failure = Object.assign(new Error(`Google sign-in failed: ${/^\w{1,40}$/.test(data.error ?? "") ? data.error : `status ${response.status}`}.`), { response: { status: response.status, data: { error: data.error } } });
    if (isInvalidGrant(failure)) throw new ReauthorizationRequired("Google rejected the saved authorization: it was revoked or passed the 7-day Testing limit.");
    throw failure;
  }
  if (missingScopes(data.scope).length > 0) throw new ReauthorizationRequired("The saved authorization lacks a required scope.");
  return {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 3600) * 1000,
    signInDaysLeft: data.refresh_token_expires_in ? data.refresh_token_expires_in / 86_400 : null,
  };
}
