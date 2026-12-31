# Acefone Dashboard

Next.js dashboard for Acefone's search and traffic performance. Search Console and GA4 history is retrieved locally, validated, then published to two Google Sheets. The dashboard reads a local, validated snapshot of that data.

## Setup

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill it in.
3. Place `oauth-client.json` and `service-account.json` in `credentials/`.
4. Run `npm run auth`, then open the printed URL on this computer in the Chrome profile that has Acefone access. It waits 15 minutes.

The OAuth app is in Testing mode, so Google ends each sign-in after 7 days. Run `npm run auth` again when that happens. Add `-- --force` to switch account. GitHub and Cloudflare use the same sign-in through encrypted secrets; see [docs/production.md](docs/production.md).

## Commands

| Command | Purpose |
| --- | --- |
| `npm run verify:gsc` | List Acefone properties; seven-day query once `GSC_PROPERTY` is set |
| `npm run verify:ga4` | List Acefone properties; seven-day query once `GA4_PROPERTY_ID` is set |
| `npm run verify:sheets` | Read titles and worksheet names of both spreadsheets |
| `npm run verify:sheets-write -- --confirm` | Writes a test value to one unused cell per spreadsheet, reads it back, clears it |
| `npm run verify:history` | Check availability 15 months back |
| `npm run extract:references` | Read keyword and page lists from the reference spreadsheets into `data/reference/` |
| `npm run extract` | Retrieve history. Finished requests are skipped, so run it again to resume |
| `npm run extract -- --client` | Also retrieve the client's own definitions (people by first source, country, section and AI platform) |
| `npm run extract -- --keyword-pages` | Also retrieve India data by day, tracked keyword and page, for main page positions |
| `npm run extract -- --weekly` | Retrieve only new dates, plus seven days of revisions. Add `--plan` to see what is missing first |
| `npm run build:data` | Build and validate all tables from saved responses; no requests |
| `npm run build:index` | Add the keyword and people index files to the current snapshot. Only needed if it was written before they existed; no requests |
| `npm run verify:data` | Compare stored data with direct API queries and the client's reports |
| `npm run verify:client` | Compare the stored client figures with every cell of the client's tracker, read-only |
| `npm run verify:keywords` | Compare keyword positions with the client's weekly keyword tracker, read-only |
| `npm run auth:check` | Check the Google sign-in without reading data |
| `npm run auth:copy -- <name>` | Put one Google secret on the clipboard without printing it |
| `npm run check:release` | Compare the new snapshot with the last released one; no requests. `-- --done` records it as released |
| `npm run publish:sheets -- --confirm` | Publish the validated build to both destination spreadsheets |
| `npm run typecheck`, `npm run lint`, `npm test` | Offline checks |

`verify:gsc` and `verify:ga4` accept `-- --all` to name every accessible property, including other clients'.

## Dashboard

Run `npm run build` once, then `npm start -- -p 3100`, and open http://localhost:3100. (Port 3000 is often taken by another project.) Use `npm run dev` while changing code.

- **Data:** pages read the snapshot in `snapshots/`, written by `npm run build:data`. The browser never contacts Google. **Refresh** reloads the latest snapshot and redraws the page; it never starts an extraction or writes to a spreadsheet.
- **Access:** there is no sign-in yet, so `src/proxy.ts` refuses any host except this computer. Add real authentication before hosting it anywhere.
- **Traffic:** Organic, Direct, Selected Pages and AI Search Traffic count people (GA4 `totalUsers`) by first source, as the client's tracker does. People cannot be added across days, so every period needs its own total from GA4. The snapshot holds single days, months, weeks, 30 days ending on a Saturday and the date menu's quick choices. Any other dates are fetched once; see Custom dates.
- **Custom dates:** a total that is not in the snapshot comes from memory, then `data/custom-periods/`, then one read-only GA4 request made by the server with the saved sign-in. Requests reuse the pipeline's own filters (`src/lib/custom-periods/core.ts`) and cover the previous period too. An answer is saved only if it is complete, unsampled and fits the stored days. Periods that ended at least 8 days ago are kept for good; newer ones are fetched again after 12 hours or when a new snapshot is published. Deleting the folder is safe. Requests are logged in `data/state/requests.jsonl` with the label `custom[...]`.
- **When a total cannot be fetched:** cards show N/A and a notice says why. "Needs to be renewed" means the Google sign-in has expired: run `npm run auth`.
- **Hosting and automation:** not live. See [docs/production.md](docs/production.md).
- **Visits:** the earlier session figures appear only under the Visits switch on Selected Pages. Whole weeks and months use GA4's own totals; other ranges add daily sessions, which can be slightly higher.
- **Tracker dates:** "Weekly tracker: 30 days" ends on the latest Saturday and compares with the window a week earlier, so the two overlap.
- **Main page position:** Cloud Telephony, AI Voice Agent, Dialer and Contact Center report the average position of each keyword's main page: the page with the most impressions over the whole period (ties: more clicks, then address). Each period picks its own page, and the dashboard says when it changed. The category figure adds up every appearance of those pages. The keyword's average over all pages is kept and shown in tooltips. This rule was worked out from the tracker's values (213 of 213 for Nov 27 - Dec 26, 2026); the client has not confirmed it.
- **Targeted Keywords:** keeps the keyword's average over all pages, for Thursday-Wednesday weeks compared with the week before.
- **Keyword dates:** categories open on 30 days ending on the latest Saturday, compared with the same window a week earlier. For custom dates, "Compare with" chooses the period before or one week earlier.
- **Keywords:** ranked by impressions in the current period, which are never sent to those pages. Positions are rounded for display; changes use the exact averages.
- **Ranking groups:** the eight cards on every keyword page count keywords by rounded position: 1, 2-3, 4-10, Page 1 (1-10), Page 2 & 3 (11-30), Page 4 to 10 (31-100), Not Ranking and Total. Page 1 already includes the first three. The page names are reporting groups, not Google's own pages. Rules: `src/lib/ranking.ts`.
- **Not Ranking:** the keyword had no observed ranking, or averaged after position 100. The drawer says which. Missing values are never turned into 101, and keywords with incomplete source data are left out and flagged instead.
- **Ranking chart:** each point is one finished report (a Thursday-Wednesday week for Targeted Keywords, 30 days ending on a Saturday for the others), never a single day.
- **Hidden sections:** the Search Metrics breakdown tables and the branded search section are in `src/components/views/hidden-sections.tsx`, not on any page. Copilot is collected but not shown. All their data is still built.
- **Data layer:** pages get figures from `src/lib/dashboard/data.ts`, which reads small index files made with each snapshot (`src/lib/pipeline/derived.ts`). A snapshot without them still works, more slowly.
- **Caching:** parsed files and results are kept in memory, up to a fixed number, under the snapshot version plus every filter. A new snapshot version empties both. Nothing depends on them surviving, so a host that restarts often is only slower. Sign-in details are never cached.
- **Address data:** pages pass `params` and `searchParams` to a child inside `<Suspense>` and never await them, so navigation stays instant.
- **Features:** Reports, Data & Automation Settings, Excel/CSV downloads and ChatGPT Analysis are switched off in `config/features.json`. Set one to `true` and run `npm run build` to bring it back. While off, its pages redirect to Search Metrics.
- **Sources and downloads:** the Source menu reads `src/lib/dashboard/sources.ts`, which lists every source and which pages offer it. Semrush and Ahrefs are placeholders. The Download menu makes no files until `exports` is switched on.
- **Design:** colours are tokens in `src/app/globals.css`; chart colours are in `src/lib/dashboard/chart.ts`. The logo is `public/brand/acefone.svg`.
- **Charts:** every trend uses `TrendChart`. Compare all indexes metrics with different units to their own average (100) and always shows actual values on hover.
- **Definitions:** brand rule, AI platforms and limits are in `config/rules.json`. `config/schedule.json` holds the planned schedule, which is disabled and only displayed.

## Data pipeline

Run `extract`, `build:data`, `verify:data`, then `publish:sheets`.

- **Resume:** each response is saved in `data/raw/` against its exact request. If sign-in expires, run `npm run auth`, then `npm run extract` again.
- **Older data:** `npm run extract -- --backfill-from 2025-09-01` adds earlier dates without repeating stored ones.
- **Newer data:** `npm run extract -- --refresh` moves the end dates forward and keeps the start date. `--plan` shows the dates and request count without retrieving.
- **Publishing:** data is written to staging tabs, read back, then swapped in with one request. Published rows older than the new data are kept. Before a republish, the current tabs are saved in `data/backups/`.
- **Rollback:** `npm run publish:sheets -- --confirm --restore data/backups/<file>.json`
- **Rules:** the brand, blog and AI platform rules and monthly table limits are in `config/rules.json`. Changing one retrieves only the affected reports.
- **Client definitions:** every client metric, with its exact filters and dates, is in `src/lib/client-metrics.ts` and the `metric_registry` tab. Their data is in `client_daily` and `client_period` (Raw Data) and `client_traffic` (Performance Report).
- **Keyword pages:** `keyword_page_daily` (Raw Data) holds the daily page rows; `keyword_tracker` (Performance Report) holds every 30-day and Thursday-Wednesday window with both main pages. Code: `src/lib/main-page.ts` and `src/lib/pipeline/keyword-pages.ts`.
- **Weekly run:** `--weekly` is ready but nothing runs it on a schedule. The prepared workflow is switched off; see [docs/production.md](docs/production.md).
- **Definitions:** every other metric is defined in the `config_lists` tab of the Raw Data spreadsheet.
