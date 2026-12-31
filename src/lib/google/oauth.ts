import { readFileSync } from "node:fs";
import { JWT, OAuth2Client } from "google-auth-library";
import { optionalEnv, requirePath } from "../env";
import { isInvalidGrant, ReauthorizationRequired } from "./errors";
import { type Access, missingScopes, OAUTH_SCOPES, oauthSecrets, requestAccess } from "./refresh";
import { mergeTokens, readTokens, writeTokens } from "./token-store";

export { missingScopes, OAUTH_SCOPES, ReauthorizationRequired };

export function createOAuthClient(redirectUri?: string): OAuth2Client {
  const file = requirePath("GOOGLE_OAUTH_CREDENTIALS_PATH");
  const { installed } = JSON.parse(readFileSync(/* turbopackIgnore: true */ file, "utf8"));
  if (!installed?.client_id || !installed?.client_secret) {
    throw new Error("The OAuth credentials file is not a Desktop app client.");
  }
  return new OAuth2Client({
    clientId: installed.client_id,
    clientSecret: installed.client_secret,
    redirectUri,
  });
}

/** "service-account" is an unused alternative for later. It never expires, but needs access to both properties. */
export function readAuthMode(): "oauth" | "service-account" {
  const mode = optionalEnv("GOOGLE_READ_AUTH") ?? "oauth";
  if (mode !== "oauth" && mode !== "service-account") throw new Error('GOOGLE_READ_AUTH must be "oauth" or "service-account".');
  return mode;
}

/** The sign-in from encrypted secrets. Nothing is written to disk, and a client never outlives its run. */
async function clientFromSecrets(access: Access, { clientId, clientSecret, refreshToken }: NonNullable<ReturnType<typeof oauthSecrets>>): Promise<OAuth2Client> {
  const client = new OAuth2Client({ clientId, clientSecret });
  client.setCredentials({ access_token: access.token, expiry_date: access.expiresAt, refresh_token: refreshToken });
  return client;
}

/** Read-only Search Console and GA4 access: secrets if they are set, otherwise the sign-in saved on this computer. */
export async function getReadClient(onAccess?: (access: Access) => void): Promise<OAuth2Client> {
  if (readAuthMode() === "oauth") {
    const secrets = oauthSecrets();
    if (!secrets) return getAuthorizedClient();
    const access = await requestAccess(secrets);
    onAccess?.(access);
    return clientFromSecrets(access, secrets);
  }
  const account = JSON.parse(readFileSync(/* turbopackIgnore: true */ requirePath("GOOGLE_SERVICE_ACCOUNT_PATH"), "utf8"));
  return new JWT({ email: account.client_email, key: account.private_key, scopes: OAUTH_SCOPES });
}

/** Returns a client with a working access token, refreshing and saving it if needed. */
export async function getAuthorizedClient(): Promise<OAuth2Client> {
  const file = requirePath("GOOGLE_OAUTH_TOKEN_PATH");
  let stored = readTokens(file);
  if (!stored) throw new ReauthorizationRequired("No saved Google authorization was found.");
  if (missingScopes(stored.scope).length > 0) {
    throw new ReauthorizationRequired("The saved authorization lacks a required scope.");
  }

  const client = createOAuthClient();
  client.setCredentials(stored);
  client.on("tokens", (fresh) => {
    stored = mergeTokens(stored!, fresh);
    writeTokens(file, stored);
  });

  try {
    await client.getAccessToken();
  } catch (error) {
    if (isInvalidGrant(error)) {
      throw new ReauthorizationRequired(
        "Google rejected the saved authorization: it was revoked or passed the 7-day Testing limit.",
      );
    }
    throw error;
  }
  return client;
}
