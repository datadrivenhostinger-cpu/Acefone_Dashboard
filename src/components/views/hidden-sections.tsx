/**
 * Sections taken off the pages at the client's request and kept for later. Nothing renders them now.
 * To bring one back, render it inside its page's report; the datasets behind them are still built.
 */
import type { Geography } from "@/lib/client-metrics";
import { GEOGRAPHIES } from "@/lib/client-metrics";
import { COLORS } from "@/lib/dashboard/chart";
import { loadClicks } from "@/lib/dashboard/data";
import { formatValue } from "@/lib/dashboard/format";
import { formatDate, formatMonth, formatRange, isWholeMonth } from "@/lib/dashboard/ranges";
import { loadBreakdown } from "@/lib/dashboard/store";
import type { Num } from "@/lib/metrics";
import { periodEnd } from "@/lib/periods";
import { rules } from "@/lib/rules";
import { type Column, DataTable } from "../data-table";
import { QuerySelect, Tabs } from "../toolbar";
import { Donut } from "../trend-chart";
import { Section } from "../ui";
import { compareColumns, compareRow } from "./ga4";
import { type RangeContext, SEARCH_METRICS } from "./shared";

/** Organic Traffic: clicks from searches that mention Acefone, against all others. */
export async function BrandedSearch({ context, geography }: { context: RangeContext; geography: Geography }) {
  const clicks = await loadClicks();
  const [now, old] = [clicks.branded(geography, context.current), clicks.branded(geography, context.previous)];
  return (
    <Section title="What people searched before clicking" note={`Google Search Console clicks, ${GEOGRAPHIES[geography]}`} help="Search Console counts clicks and GA4 counts people, so these figures will not match Organic Traffic.">
      {now.overall === null ? (
        <p className="text-muted">Search Console does not cover all of these dates.</p>
      ) : (
        <div className="grid grid-cols-1 items-center gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Donut
            slices={[
              { label: "Mention Acefone", value: now.branded!, color: COLORS[0] },
              { label: "All other clicks", value: now.other!, color: COLORS[1] },
            ]}
            unit="clicks"
          />
          <DataTable
            id="brand"
            name="Branded search clicks"
            columns={compareColumns("Searches", "Clicks")}
            rows={[compareRow("Mention Acefone (branded)", now.branded, old.branded), compareRow("All other clicks", now.other, old.other), compareRow("All search clicks", now.overall, old.overall)]}
            note="“All other clicks” is every click minus the branded ones. It includes searches Google keeps hidden, and some of those may mention Acefone too."
          />
        </div>
      )}
    </Section>
  );
}

const TABS = {
  keywords: { label: "Keywords", dimension: "keyword", plural: "keywords" },
  pages: { label: "Pages", dimension: "page", plural: "pages" },
  devices: { label: "Devices", dimension: "device", plural: "devices" },
  countries: { label: "Countries", dimension: "country", plural: "countries" },
};
export type Tab = keyof typeof TABS;
const LIMITS: Record<string, number> = { keyword: rules.breakdownLimits.query, page: rules.breakdownLimits.page, country: rules.breakdownLimits.country };

const countries = new Intl.DisplayNames("en", { type: "region" });
/** Search Console uses three-letter codes; only the ones Intl cannot name stay as codes. */
const ISO3: Record<string, string> = { ind: "IN", usa: "US", gbr: "GB", are: "AE", can: "CA", phl: "PH", pak: "PK", bgd: "BD", aus: "AU", sgp: "SG", deu: "DE", fra: "FR", nld: "NL", zaf: "ZA", nga: "NG", ken: "KE", sau: "SA", mys: "MY", idn: "ID", vnm: "VN", tha: "TH", bra: "BR", mex: "MX", esp: "ES", ita: "IT", tur: "TR", egy: "EG", lka: "LK", npl: "NP", qat: "QA", kwt: "KW", omn: "OM", bhr: "BH", isr: "IL", irl: "IE", nzl: "NZ", jpn: "JP", kor: "KR", hkg: "HK", chn: "CN", twn: "TW", rus: "RU", ukr: "UA", pol: "PL", rou: "RO", swe: "SE", nor: "NO", dnk: "DK", fin: "FI", bel: "BE", che: "CH", aut: "AT", prt: "PT", grc: "GR", cze: "CZ", hun: "HU", arg: "AR", col: "CO", chl: "CL", per: "PE", gha: "GH", uga: "UG", tza: "TZ", eth: "ET", mar: "MA", dza: "DZ", tun: "TN", irq: "IQ", irn: "IR", jor: "JO", lbn: "LB", khm: "KH", mmr: "MM", mdv: "MV", mus: "MU", btn: "BT", afg: "AF", bgr: "BG", srb: "RS", hrv: "HR", ltu: "LT", lva: "LV", est: "EE", svk: "SK", svn: "SI", cyp: "CY", ecu: "EC", ven: "VE", jam: "JM", tto: "TT", pri: "PR", dom: "DO", cri: "CR", gtm: "GT", pan: "PA", ury: "UY", zmb: "ZM", zwe: "ZW", rwa: "RW", cmr: "CM", sen: "SN", civ: "CI", uzb: "UZ", kaz: "KZ", mlt: "MT", lux: "LU", isl: "IS", bih: "BA", alb: "AL", mkd: "MK", som: "SO", moz: "MZ", mwi: "MW", bwa: "BW", nam: "NA", lby: "LY", syr: "SY", yem: "YE", pse: "PS", sdn: "SD", aze: "AZ", arm: "AM", geo: "GE", mng: "MN", lao: "LA", brn: "BN", mac: "MO", fji: "FJ", png: "PG" };
const countryName = (code: string) => (code === "zzz" ? "Unknown region" : ISO3[code] ? countries.of(ISO3[code])! : code.toUpperCase());

/** Search Metrics: keywords, pages, devices and countries. Whole-month worldwide tables. They have their own month because they cannot follow custom dates. */
export async function Breakdown({ context, tab, month }: { context: RangeContext; tab: Tab; month?: string }) {
  const { manifest, selection } = context;
  const { dimension, plural, label } = TABS[tab];
  const { months } = manifest;
  const complete = months.filter((m) => periodEnd("month", m) <= manifest.range.gsc.end);
  const follows = isWholeMonth(selection) && months.includes(selection.start);
  const chosen = month && months.includes(month) ? month : follows ? selection.start : complete.at(-1)!;
  const table = await loadBreakdown(chosen, dimension);
  const at = (name: string) => table.columns.indexOf(name);
  const through = String(table.rows[0][at("data_through")]);
  const partial = through < periodEnd("month", chosen);
  const limit = LIMITS[dimension];
  const rows = table.rows.map((r) => {
    const value = String(r[at("value")]);
    const [clicks, impressions] = [Number(r[at("clicks")]), Number(r[at("impressions")])];
    const name = dimension === "country" ? countryName(value) : dimension === "device" ? value[0] + value.slice(1).toLowerCase() : value;
    return [name, clicks, impressions, impressions ? clicks / impressions : null, r[at("position")] as Num];
  });
  const columns: Column[] = [
    { label: { keyword: "Keyword", page: "Page", device: "Device", country: "Country" }[dimension]!, format: "text", page: dimension === "page" ? "link" : undefined },
    ...SEARCH_METRICS.map((m) => ({ label: m.label, format: m.format })),
  ];
  const period = `${formatMonth(chosen)}${partial ? `, through ${formatDate(through)}` : ""}`;
  const capped = limit !== undefined && rows.length >= limit;
  return (
    <Section
      title="Where clicks come from"
      note={`Worldwide, ${period}`}
      aside={
        <QuerySelect
          name="month"
          label="Month"
          value={chosen}
          options={[...months].reverse().map((m) => ({ value: m, label: `${formatMonth(m)}${complete.includes(m) ? "" : " (partial)"}` }))}
        />
      }
    >
      <div className="mb-3">
        <Tabs name="tab" value={tab} options={Object.entries(TABS).map(([value, t]) => ({ value, label: t.label }))} />
      </div>
      <div key={`${tab}${chosen}`} className="rise">
        <DataTable
          id={`breakdown-${tab}`}
          name={`${label} ${chosen.slice(0, 7)}`}
          columns={columns}
          rows={rows}
          pageSize={8}
          search={dimension === "device" ? undefined : `Search ${plural}`}
          note={[
            `These lists are kept by whole month and for all countries together${chosen !== selection.start || !follows ? `, so they do not follow the page dates (${formatRange(selection)})` : ""}.`,
            capped ? `Only the top ${formatValue(limit, "count")} by clicks are kept, so the rows do not add up to the site total.` : "",
            dimension === "keyword" ? "Google hides some searches, and those are not listed." : "",
          ]
            .filter(Boolean)
            .join(" ")}
          about={[
            ["Period", period],
            ["Geography", "Worldwide"],
            ["Compared with", "No comparison"],
            ["Row limit", capped ? `Top ${limit} by clicks` : "None reached"],
          ]}
        />
      </div>
    </Section>
  );
}
