import { appendFileSync } from "node:fs";
import { getReadClient } from "../src/lib/google/oauth";
import { oauthSecrets } from "../src/lib/google/refresh";
import { run } from "./_shared";

const WARN_DAYS = 2;

/** Asks Google for an access token before anything else runs. It reads no data and changes nothing. */
run(async () => {
  const say = (line: string) => {
    console.log(line);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ${line}\n`);
  };
  await getReadClient(({ signInDaysLeft: days }) => {
    if (days === null) return say("Google sign-in works and has no fixed end date.");
    say(`Google sign-in works for about ${days.toFixed(1)} more days.`);
    if (days < WARN_DAYS) console.log("::warning::The Google sign-in ends soon. Sign in again and update the secrets.");
  });
  if (!oauthSecrets()) say("Google sign-in works, using the files on this computer.");
});
