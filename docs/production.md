# Production setup

To publish the client demonstration, follow [demo-deployment.md](demo-deployment.md). This page covers the full setup, with the weekly update.

Nothing here is live. This is what hosting and the weekly update need, and what is already prepared.

## Target

- **Private GitHub repository:** code only. No data, credentials or tokens.
- **GitHub Actions:** `.github/workflows/weekly.yml` collects, validates and publishes. Its schedule is commented out, and every run is skipped until `AUTOMATION_ENABLED` is `true`.
- **Cloudflare Workers:** serves the dashboard, behind Cloudflare Access.
- **Workers KV, three namespaces:** the snapshot, retrieved custom periods, and the pipeline's saved state. KV has no public address.
- **Google Sheets:** unchanged. Both spreadsheets are still written by `publish:sheets`.

## Google sign-ins

| Used for | Sign-in |
| --- | --- |
| Search Console and GA4 | The Desktop OAuth app and the authorized Google account, read-only |
| Both spreadsheets | The service account |

On this computer the OAuth sign-in comes from `credentials/` and `tokens/`. On GitHub and Cloudflare it comes from three encrypted secrets, which must all be set. Nothing is written to disk there, and access tokens are never kept.

### While the OAuth app is in Testing mode

Google ends the sign-in 7 days after it is made, so it has to be renewed **every week, shortly before the Tuesday run**:

1. `npm run auth -- --force` and sign in.
2. `npm run auth:copy -- GOOGLE_OAUTH_REFRESH_TOKEN` puts the new token on the clipboard without showing it.
3. Paste it into the GitHub secret, then into the Cloudflare one (`npx wrangler secret put GOOGLE_OAUTH_REFRESH_TOKEN`).

Every run starts by checking the sign-in and says how many days are left. With less than two, it shows a warning.

### When it has ended or was withdrawn

- **Weekly run:** stops at its first check, before any data is read or changed. The spreadsheets, the dashboard and the saved state stay as they were. If it ends during collection, the run stops without trying again, and nothing is published.
- **Dashboard:** everything in the snapshot and every saved custom period still works. Only custom dates nobody has asked for yet show N/A, with a notice that the connection needs renewing.

### Moving to production mode later

Change the app's publishing status in Google Cloud, then do the three steps above once more: a token made in Testing mode keeps its 7-day limit. No code changes. The check then says the sign-in has no fixed end date.

### Service account for reading, later

`GOOGLE_READ_AUTH=service-account` still works as an alternative for the weekly run. It needs Restricted access in Search Console (granted by an owner) and Viewer in GA4 (granted by an administrator). The hosted dashboard would need the same option added.

## Secrets (names only)

GitHub environment `production`:

- `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`
- `GOOGLE_SERVICE_ACCOUNT_JSON` (spreadsheets only)
- `GSC_PROPERTY`, `GA4_PROPERTY_ID`
- `RAW_DATA_SPREADSHEET_ID`, `PERFORMANCE_REPORT_SPREADSHEET_ID`
- `KEYWORD_REFERENCE_SPREADSHEET_ID`, `PAGES_REFERENCE_SPREADSHEET_ID` (only so the publisher can refuse to write to them)
- `CLOUDFLARE_API_TOKEN` (Workers KV Storage: Edit; add Workers Scripts: Edit only for code deployments), `CLOUDFLARE_ACCOUNT_ID`
- `STATE_KV_NAMESPACE_ID`, `SNAPSHOT_KV_NAMESPACE_ID`

Repository variable: `AUTOMATION_ENABLED`.

Worker: `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`, `GA4_PROPERTY_ID`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`. The Worker never gets the service account key.

`npm run auth:copy -- <name>` copies any of the Google values without printing it.

## Weekly run: Tuesday 6:00 AM IST (`30 0 * * 2` UTC)

1. Check the Google sign-in and both spreadsheets, then restore the state of the last successful run. Stop if there is none, so the whole history is never collected again by accident.
2. `extract -- --weekly`: new finalized dates plus seven days of revisions. Three attempts; finished requests are kept between them.
3. `build:data`: every table, all validation checks, and the indexed snapshot. A failed check stops the run.
4. `check:release`: refuses a snapshot that starts later, ends earlier or lost more than 1% of any table. Names a source that Google finalized late.
5. `publish:sheets`: staging tabs, every cell read back, then one swap.
6. Release the snapshot to KV: files under the new version first, checked, `manifest.json` last. The previous version stays for a rollback.
7. Save the state, dated and as the latest.

**Failure:** before step 5 nothing clients see has changed. After it, the spreadsheets are new and the dashboard still shows the last good snapshot. Either way, run the workflow again: it starts from the last good state, and repeating a publication replaces the same rows.

**Monthly figures** are part of the same run: the month under way is collected whole each week.

**First use:** the state has to be uploaded once from the computer that holds `data/`. Record the current snapshot with `npm run check:release -- --done`, then bundle `data/raw`, `data/state` and `data/reference`.

## The Cloudflare build

`HOSTING=cloudflare npx opennextjs-cloudflare build` makes it. `npm run build` and the local dashboard are unaffected. Settings are in `wrangler.jsonc` and `open-next.config.ts`. What differs when hosted:

- **Cache Components and partial prefetching are off.** With them on, every page failed on Cloudflare's runtime. The adapter's fix is open: https://github.com/opennextjs/opennextjs-cloudflare/pull/1318
- **Access:** `cloudflare/worker.mjs` refuses requests without a token, and its Durable Object verifies the Cloudflare Access token before anything else, including files, and `src/proxy.ts` checks it again. If the settings are missing, everything is refused.
- **Snapshot and custom periods:** read from KV (`src/lib/hosting.ts`). Never put the snapshot in static assets behind a path check: in testing, an encoded address got past one.
- **Memory:** finished results are shared between visitors, unfinished work is not, because Workers forbids it.
- **Build from a clean clone.** A build in the project folder would pack `.env.local` into the result. The adapter does not officially support Windows; the build made there passed every test, but use Linux in GitHub Actions once deployments are automated.
- **Plan:** a page needs about 30 to 95 ms of CPU, nearly all of it Next.js and React drawing the page. A free Worker request may use 10 ms, so the pages are drawn in a Durable Object, which has its own allowance (30 seconds in Cloudflare's table). The Worker in front only passes requests on.

**Dashboard rollback:** copy `snapshots/<version>/manifest.json` in KV over `snapshots/manifest.json`.
