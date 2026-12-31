import { readFileSync } from "node:fs";
import { sheets } from "@googleapis/sheets";
import { JWT } from "google-auth-library";
import { requirePath } from "../env";

/** Accepts a full spreadsheet URL or a bare ID. */
export function parseSpreadsheetId(input: string): string {
  const value = input.trim();
  const id = value.match(/\/spreadsheets\/d\/([\w-]+)/)?.[1] ?? value;
  if (!/^[\w-]{20,}$/.test(id)) throw new Error("Not a valid spreadsheet URL or ID.");
  return id;
}

/** 0-based column index to letters: 0 is A, 26 is AA. */
export function columnLetters(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

/** Read-only unless write access is requested explicitly. */
export function sheetsClient({ write = false } = {}) {
  const account = JSON.parse(readFileSync(requirePath("GOOGLE_SERVICE_ACCOUNT_PATH"), "utf8"));
  const auth = new JWT({
    email: account.client_email,
    key: account.private_key,
    scopes: [`https://www.googleapis.com/auth/spreadsheets${write ? "" : ".readonly"}`],
  });
  return sheets({ version: "v4", auth, retry: false });
}
