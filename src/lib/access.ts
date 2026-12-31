import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

let keys: { team: string; find: JWTVerifyGetKey } | null = null;

/**
 * Who Cloudflare Access let in, or null. Access already stops strangers; this makes sure a request really came
 * through it, so a wrong setting in the Cloudflare account can never open the dashboard. Anything missing or
 * unexpected means null.
 */
export async function verifyAccess(headers: Headers, team: string | undefined, audience: string | undefined, find?: JWTVerifyGetKey): Promise<string | null> {
  const token = headers.get("cf-access-jwt-assertion");
  if (!token || !audience || !team || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team)) return null;
  if (!find && keys?.team !== team) keys = { team, find: createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`)) };
  try {
    const { payload } = await jwtVerify(token, find ?? keys!.find, { issuer: `https://${team}`, audience, algorithms: ["RS256"], requiredClaims: ["exp"] });
    return typeof payload.email === "string" && payload.email ? payload.email : null;
  } catch {
    return null;
  }
}
