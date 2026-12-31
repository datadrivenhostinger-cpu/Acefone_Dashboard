import { existsSync } from "node:fs";
import path from "node:path";

export type EnvName =
  | "GSC_PROPERTY"
  | "GA4_PROPERTY_ID"
  | "RAW_DATA_SPREADSHEET_ID"
  | "PERFORMANCE_REPORT_SPREADSHEET_ID"
  | "KEYWORD_REFERENCE_SPREADSHEET_ID"
  | "PAGES_REFERENCE_SPREADSHEET_ID"
  | "GOOGLE_OAUTH_CREDENTIALS_PATH"
  | "GOOGLE_SERVICE_ACCOUNT_PATH"
  | "GOOGLE_OAUTH_TOKEN_PATH"
  | "GOOGLE_OAUTH_CLIENT_ID"
  | "GOOGLE_OAUTH_CLIENT_SECRET"
  | "GOOGLE_OAUTH_REFRESH_TOKEN"
  | "GOOGLE_READ_AUTH";

/** Next.js loads .env.local itself; local scripts call this instead. */
export function loadLocalEnv(): void {
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
}

export function optionalEnv(name: EnvName): string | undefined {
  return process.env[name]?.trim() || undefined;
}

export function requireEnv(name: EnvName): string {
  const value = optionalEnv(name);
  if (!value) throw new Error(`${name} is not set (.env.local on this computer, a secret when hosted)`);
  return value;
}

export function requirePath(name: EnvName): string {
  // Never bundled: these are private files, found only while running.
  return path.resolve(/* turbopackIgnore: true */ requireEnv(name));
}
