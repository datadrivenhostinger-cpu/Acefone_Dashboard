import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Credentials } from "google-auth-library";

export type StoredTokens = Credentials & { authorized_at: string };

const DAY_MS = 86_400_000;
/** Google expires refresh tokens after 7 days while the app is in Testing. */
export const TESTING_TOKEN_LIFETIME_DAYS = 7;

export function readTokens(file: string): StoredTokens | null {
  if (!existsSync(/* turbopackIgnore: true */ file)) return null;
  try {
    const value = JSON.parse(readFileSync(/* turbopackIgnore: true */ file, "utf8"));
    return value?.refresh_token && value?.authorized_at ? value : null;
  } catch {
    return null; // Unreadable file: treated as "not authorized", never printed.
  }
}

export function writeTokens(file: string, tokens: StoredTokens): void {
  const dir = path.dirname(file);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    restrictToCurrentUser(dir);
  }
  const temp = `${file}.tmp`;
  writeFileSync(temp, JSON.stringify(tokens, null, 2), { mode: 0o600 });
  renameSync(temp, file);
}

/** Windows ignores POSIX modes, so the folder ACL is set explicitly. */
function restrictToCurrentUser(dir: string): void {
  if (process.platform !== "win32") return;
  const user = `${process.env.USERDOMAIN ?? os.hostname()}\\${os.userInfo().username}`;
  execFileSync(
    "icacls",
    [dir, "/inheritance:r", "/grant:r", `${user}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F"],
    { stdio: "ignore" },
  );
}

/** Refresh responses omit refresh_token, so the stored one is kept. */
export function mergeTokens(stored: StoredTokens, fresh: Credentials): StoredTokens {
  return {
    ...stored,
    ...fresh,
    refresh_token: fresh.refresh_token ?? stored.refresh_token,
    authorized_at: stored.authorized_at,
  };
}

export function daysUntilTestingExpiry(authorizedAt: string, now = Date.now()): number {
  return TESTING_TOKEN_LIFETIME_DAYS - (now - Date.parse(authorizedAt)) / DAY_MS;
}
