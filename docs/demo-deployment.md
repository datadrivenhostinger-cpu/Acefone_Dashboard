# Publishing the client demonstration

Everything here is done by you, by hand. Nothing in the project deploys by itself, and the weekly automation stays off.

Two folders are used:

- **Project folder:** `C:\Projects\DataDriven\Acefone_Dashboard`. It holds the data and the Google sign-in.
- **Deploy folder:** `C:\Projects\DataDriven\Acefone_Deploy`, a clean copy made from GitHub in step 4. Always build there. A build in the project folder would pack `.env.local` into the result.

Commands are for PowerShell.

## 1. Cloudflare account and storage

1. Sign in at https://dash.cloudflare.com, or create a free account. Turn on two-factor authentication.
2. Open **Zero Trust**, choose a team name and the **Free** plan. Cloudflare asks for payment details here even though the Free plan costs nothing. Your team domain is `<team name>.cloudflareaccess.com`.
3. In the project folder, sign in and create the two stores. If Wrangler offers to change the configuration for you, answer no.

   ```powershell
   npx wrangler login
   npx wrangler kv namespace create acefone-snapshot
   npx wrangler kv namespace create acefone-periods
   ```

4. Each command prints an ID. In `wrangler.jsonc`, put the first in place of `REPLACE_SNAPSHOT_NAMESPACE` and the second in place of `REPLACE_PERIODS_NAMESPACE`. These IDs are not secret.

| Store | Holds | Needed for the demonstration |
| --- | --- | --- |
| Snapshot | The validated reporting data | Yes |
| Periods | Results of custom GA4 dates, so each is fetched from Google only once | Yes |
| State | Where the weekly run left off | No. Create it when automation starts |

They are separate so that the weekly run can later be given the first and third without the dashboard ever reaching the third.

## 2. Private GitHub repository

1. At https://github.com/new, name it `acefone-dashboard`, choose **Private**, and leave README, .gitignore and license off.
2. In the project folder:

   ```powershell
   git init -b main
   git add .
   git ls-files credentials tokens data snapshots logs reference release .env.local
   ```

   The last command must print nothing. If it prints a file name, stop.

3. Then:

   ```powershell
   git commit -m "Acefone dashboard"
   git remote add origin https://github.com/<your account>/acefone-dashboard.git
   git push -u origin main
   ```

No GitHub secrets are needed for the demonstration.

## 3. Upload the data

In the project folder, in this order. The last command makes the data visible to the dashboard, so run it only after the one before has succeeded.

```powershell
npm run release:snapshot
npx wrangler kv bulk put release/files.json --namespace-id <snapshot ID> --remote
npx wrangler kv key put snapshots/manifest.json --path release/manifest.json --namespace-id <snapshot ID> --remote
Remove-Item -Recurse release
```

This writes 246 entries. The free plan allows 1,000 a day.

## 4. Deploy

```powershell
cd C:\Projects\DataDriven
git clone https://github.com/<your account>/acefone-dashboard.git Acefone_Deploy
cd Acefone_Deploy
npm ci
$env:HOSTING = "cloudflare"
npx opennextjs-cloudflare build
npx wrangler deploy
```

`npm ci` and the build take a few minutes each. The first time, Wrangler may ask you to choose a `workers.dev` subdomain. It then prints the address, `https://acefone-dashboard.<subdomain>.workers.dev`. Open it: it must say **Not available.** The dashboard refuses everyone until step 5 is finished.

## 5. Sign-in for the client (Cloudflare Access)

1. **Zero Trust > Integrations > Identity providers > Add new identity provider > One-time PIN.** Visitors get a code by email, so nobody needs a password.
2. **Workers & Pages > acefone-dashboard > Access > Protect this Worker behind Access > All traffic.** Choose **Cloudflare account** as the policy for now, and apply.
3. **Zero Trust > Access > Applications**, open the new application and edit its policies: one **Allow** policy, **Include > Emails**, listing your address and each client address. Remove the Cloudflare account policy. Never use **Everyone** or **Bypass**.
4. Under the application's login methods, allow One-time PIN. Set the session length, for example 24 hours.
5. Under **Additional settings**, copy the **Application Audience (AUD) Tag**.

Cloudflare changes these menus from time to time. The names above are from its documentation in December 2026.

## 6. Secrets

In the deploy folder, run each line and paste the value when asked. The values are encrypted and cannot be read back.

```powershell
npx wrangler secret put ACCESS_TEAM_DOMAIN
npx wrangler secret put ACCESS_AUD
npx wrangler secret put GA4_PROPERTY_ID
npx wrangler secret put GOOGLE_OAUTH_CLIENT_ID
npx wrangler secret put GOOGLE_OAUTH_CLIENT_SECRET
npx wrangler secret put GOOGLE_OAUTH_REFRESH_TOKEN
```

- `ACCESS_TEAM_DOMAIN`: `<team name>.cloudflareaccess.com`, without `https://`.
- `ACCESS_AUD`: the tag from step 5.
- `GA4_PROPERTY_ID`: copy it from `.env.local`.
- The three Google values: in the project folder, `npm run auth:copy -- GOOGLE_OAUTH_CLIENT_ID` (then the other two names) puts each on the clipboard without showing it. If Windows clipboard history is on, clear it afterwards (Win+V, Clear all).

The service account key does not go to Cloudflare.

## 7. Test

1. **Stranger:** in a private window, open the address. You must see Cloudflare's sign-in page, not the dashboard. An email that is not on the list must not receive a code.
2. **You:** sign in and open all 10 pages. The November 2026 India figure for Organic Traffic is 4,313. The Source and Download menus open; downloads, Semrush and Ahrefs say they are coming soon.
3. **Dates of the data:** each page says when it was updated, and **About this data** gives the last date it covers: Dec 28, 2026 for Search Console and Dec 27, 2026 for GA4.
4. **Custom dates:** on Organic Traffic, pick dates nobody has used. The figures should appear in a few seconds, and at once the second time.
5. **Free plan:** run this in the deploy folder, then open all 10 pages twice, and once more after leaving the dashboard alone for ten minutes:

   ```powershell
   npx wrangler tail acefone-dashboard --format json | Select-String '"cpuTime"|"outcome"'
   ```

   Every outcome should be `"ok"`. Entries of 40 ms or much more are the page object at work and are expected. `"exceededCpu"`, or a page showing Error 1102, means the free plan is not enough: see below.

Send the client the address only after all five pass.

## If the free plan is not enough

Cloudflare's documentation contradicts itself on the processing time a Durable Object gets on the free plan: one table says 30 seconds, another passage says the same 10 ms as a Worker. Published measurements found about 30 seconds. Step 7.5 settles it for your account. If it fails, Workers Paid (from $5 a month) removes the limit with no change to the code.

## Keeping it running

- **Google sign-in, every 7 days:** only new custom dates depend on it. `npm run auth -- --force` in the project folder, then `npm run auth:copy -- GOOGLE_OAUTH_REFRESH_TOKEN`, then step 6's last line. Without it, all pages and every custom period already fetched keep working, and new custom dates show a notice.
- **A code change:** commit and push from the project folder. In the deploy folder: `git pull`, `npm ci`, then the last three lines of step 4.
- **Undo a deployment:** `npx wrangler rollback`.
- **Close it at once:** `npx wrangler secret delete ACCESS_AUD`. Everyone is refused until it is set again.
