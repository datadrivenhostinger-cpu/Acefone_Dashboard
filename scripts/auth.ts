import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { CodeChallengeMethod } from "google-auth-library";
import { requirePath } from "../src/lib/env";
import {
  createOAuthClient,
  getAuthorizedClient,
  missingScopes,
  OAUTH_SCOPES,
  ReauthorizationRequired,
} from "../src/lib/google/oauth";
import { daysUntilTestingExpiry, readTokens, writeTokens } from "../src/lib/google/token-store";
import { updateStatus } from "./_data";
import { run } from "./_shared";

const TIMEOUT_MS = 15 * 60_000;

async function authorize(): Promise<void> {
  const state = randomBytes(32).toString("hex");
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address() as AddressInfo;
  const client = createOAuthClient(`http://127.0.0.1:${port}/callback`);
  const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
  let timer: NodeJS.Timeout | undefined;

  try {
    const code = await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("Timed out waiting for Google sign-in.")), TIMEOUT_MS);
      server.on("request", (req, res) => {
        const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
        // Ignore anything that is not Google's reply to this exact sign-in.
        if (url.pathname !== "/callback" || url.searchParams.get("state") !== state) {
          res.writeHead(404).end();
          return;
        }
        const received = url.searchParams.get("code");
        res.writeHead(200, { "Content-Type": "text/plain", Connection: "close" });
        res.end(
          received
            ? "Google replied. You can close this tab and return to the terminal."
            : "Access was not granted. Return to the terminal.",
        );
        if (received) resolve(received);
        else reject(new Error("Google sign-in was declined or blocked."));
      });
      // The URL holds no secrets or tokens: only the client ID, state and PKCE challenge.
      const authUrl = client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent select_account",
        scope: OAUTH_SCOPES,
        state,
        code_challenge: codeChallenge,
        code_challenge_method: CodeChallengeMethod.S256,
      });
      console.log(`Open this URL in the Chrome profile that has Acefone access:\n\n${authUrl}\n`);
      console.log("Allow both permissions. Waiting up to 15 minutes; keep this terminal open.");
    });

    const { tokens } = await client.getToken({ code, codeVerifier });
    if (missingScopes(tokens.scope).length > 0) {
      throw new Error("Both read-only permissions are required. Run the command again and tick both.");
    }
    if (!tokens.refresh_token) throw new Error("Google did not return a refresh token. Run the command again.");
    writeTokens(requirePath("GOOGLE_OAUTH_TOKEN_PATH"), {
      ...tokens,
      authorized_at: new Date().toISOString(),
    });
  } finally {
    clearTimeout(timer);
    server.close();
    server.closeAllConnections();
  }
}

run(async () => {
  let needsSignIn = process.argv.includes("--force");
  if (!needsSignIn) {
    try {
      await getAuthorizedClient();
    } catch (error) {
      if (!(error instanceof ReauthorizationRequired)) throw error;
      needsSignIn = true;
    }
  }
  if (needsSignIn) await authorize();

  const saved = readTokens(requirePath("GOOGLE_OAUTH_TOKEN_PATH"))!;
  updateStatus({ authorizedAt: saved.authorized_at });
  const days = daysUntilTestingExpiry(saved.authorized_at);
  console.log(needsSignIn ? "Authorized. Tokens saved." : "Existing authorization is valid.");
  console.log(`Testing mode: sign in again in about ${Math.max(0, days).toFixed(1)} days.`);
});
