import { type NextRequest, NextResponse } from "next/server";
import { verifyAccess } from "./lib/access";
import { isDisabledRoute, LANDING } from "./lib/dashboard/features";
import { hosted } from "./lib/hosting";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Hosted: only people Cloudflare Access signed in. Otherwise: only this computer, because there is no sign-in here. */
async function allowed(request: NextRequest, host: string): Promise<boolean> {
  if (hosted) return (await verifyAccess(request.headers, process.env.ACCESS_TEAM_DOMAIN, process.env.ACCESS_AUD)) !== null;
  return LOCAL.has(host.replace(/:\d+$/, ""));
}

/** The dashboard holds private client data. Addresses of switched-off features go to the landing page. */
export async function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  if (!(await allowed(request, host))) return new NextResponse("Not available.", { status: 403 });
  if (isDisabledRoute(request.nextUrl.pathname)) return NextResponse.redirect(new URL(LANDING, `${hosted ? "https" : "http"}://${host}`));
  return NextResponse.next();
}
