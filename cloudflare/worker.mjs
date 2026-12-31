import { DurableObject } from "cloudflare:workers";
import { verifyAccess } from "../src/lib/access";

/** Built files that hold no data. Everything else is drawn by the dashboard itself. */
const FILES = /^\/(_next\/static\/|brand\/|icon\.png$)/;

const refused = () => new Response("Not available.", { status: 403, headers: { "Cache-Control": "no-store" } });

/**
 * The dashboard. A page needs far more processing time than a free Worker request may use, and a Durable Object
 * has its own, larger allowance. It has no address: only the Worker below can reach it. Nothing is stored in it,
 * so losing it only makes the next page slower.
 */
export class Dashboard extends DurableObject {
  async fetch(request) {
    // Before anything else, files included: without a valid Access token nothing below runs.
    if (!(await verifyAccess(request.headers, this.env.ACCESS_TEAM_DOMAIN, this.env.ACCESS_AUD))) return refused();
    if (request.method === "GET" && FILES.test(new URL(request.url).pathname)) return this.env.ASSETS.fetch(request);
    const { default: openNext } = await import("../.open-next/worker.js");
    return openNext.fetch(request, this.env, this.ctx);
  }
}

/** Only passes requests on. Even checking a token can exceed the free allowance here after a quiet spell. */
const worker = {
  async fetch(request, env) {
    if (!request.headers.has("cf-access-jwt-assertion")) return refused();
    // One object is enough for a small team, and it keeps recent results in memory for everyone.
    return env.DASHBOARD.get(env.DASHBOARD.idFromName("dashboard"), { locationHint: "apac" }).fetch(request);
  },
};
export default worker;
