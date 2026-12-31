import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { requirePath } from "../src/lib/env";
import { readTokens } from "../src/lib/google/token-store";
import { run } from "./_shared";

const file = (name: Parameters<typeof requirePath>[0]) => readFileSync(requirePath(name), "utf8");
const SECRETS: Record<string, () => string | null | undefined> = {
  GOOGLE_OAUTH_CLIENT_ID: () => JSON.parse(file("GOOGLE_OAUTH_CREDENTIALS_PATH")).installed.client_id,
  GOOGLE_OAUTH_CLIENT_SECRET: () => JSON.parse(file("GOOGLE_OAUTH_CREDENTIALS_PATH")).installed.client_secret,
  GOOGLE_OAUTH_REFRESH_TOKEN: () => readTokens(requirePath("GOOGLE_OAUTH_TOKEN_PATH"))?.refresh_token,
  GOOGLE_SERVICE_ACCOUNT_JSON: () => file("GOOGLE_SERVICE_ACCOUNT_PATH"),
};

/** Puts one secret on the clipboard to paste into GitHub or Cloudflare. It is never printed. */
run(async () => {
  const name = process.argv[2] ?? "";
  if (!Object.hasOwn(SECRETS, name)) throw new Error(`Name one of: ${Object.keys(SECRETS).join(", ")}.`);
  const value = SECRETS[name]()?.trim();
  if (!value) throw new Error(`${name} has no saved value.`);
  const [command, ...args] = process.platform === "win32" ? ["clip"] : process.platform === "darwin" ? ["pbcopy"] : ["xclip", "-selection", "clipboard"];
  if (spawnSync(command, args, { input: value, stdio: ["pipe", "ignore", "ignore"] }).status !== 0) throw new Error("The clipboard is not available.");
  console.log(`${name} is on the clipboard. Paste it, then copy something else.`);
});
