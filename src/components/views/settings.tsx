import type { ReactNode } from "react";
import schedule from "../../../config/schedule.json";
import { formatDate } from "@/lib/dashboard/ranges";
import { SOURCES } from "@/lib/dashboard/sources";
import { getManifest, loadStatus } from "@/lib/dashboard/store";
import { rules } from "@/lib/rules";
import { DataTable } from "../data-table";
import { formatStamp, Frame } from "../frame";
import { Section } from "../ui";

const TOKEN_DAYS = 7;
const DAY = 86_400_000;

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 border-b border-line py-2 last:border-0 sm:grid-cols-[240px_1fr]">
      <dt className="font-medium text-ink">{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function State({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span aria-hidden="true" className={`size-2 rounded-full ${ok === null ? "bg-muted" : ok ? "bg-good" : "bg-bad"}`} />
      {children}
    </span>
  );
}

export async function Settings() {
  const [manifest, status] = await Promise.all([getManifest(), loadStatus()]);
  const now = status.readAt;
  const expires = status.authorizedAt ? Date.parse(status.authorizedAt) + TOKEN_DAYS * DAY : null;
  const signedIn = expires !== null && expires > now;
  const { extraction, publication } = { extraction: status.lastExtraction, publication: status.lastPublication };
  const age = (end: string) => Math.floor((now - Date.parse(end)) / DAY);
  return (
    <Frame
      title="Data & Automation Settings"
      source="both"
      geography="India and worldwide"
      manifest={manifest}
      period="Current status"
      comparison={null}
      definitions={[]}
    >
      {manifest && (
        <>
          <Section title="Connections" note="as of the last use; this page does not contact Google">
            <dl>
              <Row term="Google Search Console">
                <State ok={extraction ? true : null}>{extraction ? `Worked at the last extraction, ${formatStamp(extraction)}` : "Not used yet"}</State>
              </Row>
              <Row term="Google Analytics 4">
                <State ok={extraction ? true : null}>{extraction ? `Worked at the last extraction, ${formatStamp(extraction)}` : "Not used yet"}</State>
              </Row>
              <Row term="Google Sheets">
                <State ok={publication ? true : null}>{publication ? `Worked at the last publication, ${formatStamp(publication)}` : "Not used yet"}</State>
              </Row>
              <Row term="Google sign-in">
                <State ok={expires === null ? null : signedIn}>
                  {expires === null
                    ? "Unknown"
                    : signedIn
                      ? `Authorized. Expires around ${formatStamp(new Date(expires).toISOString())}, because the Google app is in Testing mode`
                      : "Expired. Run npm run auth before the next extraction"}
                </State>
              </Row>
            </dl>
          </Section>
          <Section title="Data Freshness and Coverage">
            <dl>
              <Row term="Last successful extraction">{extraction ? formatStamp(extraction) : "Unknown"}</Row>
              <Row term="Last successful publication">{publication ? formatStamp(publication) : "Unknown"}</Row>
              <Row term="Dashboard snapshot built">{formatStamp(manifest.builtAt)}</Row>
              {(["gsc", "ga4"] as const).map((id) => (
                <Row key={id} term={SOURCES[id].name}>
                  {formatDate(manifest.range[id].start)} to {formatDate(manifest.range[id].end)} ({SOURCES[id].zone}). Latest day is {age(manifest.range[id].end)} days old.{" "}
                  {manifest.missingDates[id].length === 0 ? "No missing dates." : `Unavailable: ${manifest.missingDates[id].map(formatDate).join(", ")}.`}
                </Row>
              ))}
              <Row term="Monthly breakdowns">
                {manifest.months.length} months, worldwide. Up to {rules.breakdownLimits.query.toLocaleString("en-US")} keywords, {rules.breakdownLimits.page} pages and {rules.breakdownLimits.country} countries each.
              </Row>
            </dl>
          </Section>
          <Section title="Automation">
            <dl>
              <Row term="Status">
                <State ok={null}>{schedule.enabled ? "Enabled" : "Disabled. Nothing runs automatically"}</State>
              </Row>
              {schedule.jobs.map((job) => (
                <Row key={job.name} term={`${job.name} update (planned)`}>
                  {job.when}
                </Row>
              ))}
              <Row term="Data retention (planned)">
                Rolling {schedule.retention.months} months of detailed data. {schedule.retention.enabled ? "Active." : "Not active, so nothing is deleted."}
              </Row>
              <Row term="Updating by hand">Run the extraction commands in the README, then choose Refresh. Refreshing this page never contacts Google.</Row>
            </dl>
          </Section>
          <Section title="Datasets">
            <DataTable
              id="datasets"
              name="Dataset row counts"
              columns={[
                { label: "Dataset", format: "text" },
                { label: "Spreadsheet", format: "text" },
                { label: "Rows", format: "count" },
              ]}
              pageSize={25}
              rows={Object.entries(manifest.rowCounts).map(([name, rows]) => [
                name,
                ["summary", "keywords", "pages", "ai_chatgpt"].includes(name) ? "Performance Report and Sunday–Saturday weeks" : "Raw Data",
                rows,
              ])}
              note="Performance Report rows here include Sunday–Saturday weeks, which are kept for the dashboard and not published to the spreadsheet."
            />
          </Section>
          <Section title="Validation" note="checks passed when this snapshot was built" open={false}>
            <dl>
              {manifest.checks.map((c) => (
                <Row key={c.name} term={c.name}>
                  <State ok>{c.detail}</State>
                </Row>
              ))}
            </dl>
          </Section>
        </>
      )}
    </Frame>
  );
}
