import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import Module from "node:module";
import { test } from "node:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { verifyAccess } from "../src/lib/access";
import type { Saved } from "../src/lib/custom-periods/core";
import { LruCache } from "../src/lib/dashboard/lru";
import { describeError, redact, ReauthorizationRequired } from "../src/lib/google/errors";
import { getReadClient } from "../src/lib/google/oauth";
import { OAUTH_SCOPES, oauthSecrets, requestAccess } from "../src/lib/google/refresh";
import { expiredKeys, snapshotUpload } from "../src/lib/pipeline/release";
import { isRetryable } from "../src/lib/pipeline/retry";
import type { Manifest } from "../src/lib/pipeline/snapshot";

const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown };
const original = loader._load;
loader._load = (name, ...rest) => (name === "server-only" ? {} : original(name, ...rest));

const SECRETS = { clientId: "id-1", clientSecret: "hidden-secret", refreshToken: "hidden-refresh" };
const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
const good = { access_token: "hidden-access", expires_in: 3600, scope: OAUTH_SCOPES.join(" ") };

test("secrets are traded for an access token, and the sign-in's remaining life is known only in Testing mode", async () => {
  let sent: RequestInit | undefined;
  const access = await requestAccess(SECRETS, (async (_url, init) => ((sent = init), new Response(JSON.stringify({ ...good, refresh_token_expires_in: 432_000 })))) as typeof fetch);
  assert.equal(access.token, "hidden-access");
  assert.equal(access.signInDaysLeft, 5);
  assert.equal((sent!.body as URLSearchParams).get("grant_type"), "refresh_token");
  assert.equal((await requestAccess(SECRETS, reply(200, good))).signInDaysLeft, null);
});

test("an ended or withdrawn sign-in is named, never retried, and shows no secret", async () => {
  const ended = await requestAccess(SECRETS, reply(400, { error: "invalid_grant", error_description: "hidden-refresh" })).catch((e) => e);
  assert.ok(ended instanceof ReauthorizationRequired);
  assert.equal(describeError(ended).kind, "authentication");
  assert.equal(isRetryable(ended), false);
  await assert.rejects(requestAccess(SECRETS, reply(200, { ...good, scope: OAUTH_SCOPES[0] })), /lacks a required scope/);
  const client = await requestAccess(SECRETS, reply(401, { error: "invalid_client" })).catch((e) => e);
  assert.equal(describeError(client).kind, "authentication");
  const down = await requestAccess(SECRETS, reply(503, "busy")).catch((e) => e);
  assert.equal(isRetryable(down), true, "Google being down is not a sign-in problem");
  for (const e of [ended, client, down]) assert.doesNotMatch(JSON.stringify([e.message, e.stack, e]), /hidden/);
  assert.doesNotMatch(redact('refresh_token=hidden-1&x {"client_secret":"hidden-2"} access_token: hidden-3'), /hidden/);
});

test("sign-in secrets come all together or not at all, and are used without touching the disk", async (t) => {
  const old = { ...process.env };
  const realFetch = globalThis.fetch;
  t.after(() => {
    process.env = old;
    globalThis.fetch = realFetch;
  });
  for (const n of ["CLIENT_ID", "CLIENT_SECRET", "REFRESH_TOKEN"]) delete process.env[`GOOGLE_OAUTH_${n}`];
  delete process.env.GOOGLE_READ_AUTH;
  assert.equal(oauthSecrets(), null);
  process.env.GOOGLE_OAUTH_CLIENT_ID = "id-1";
  assert.throws(oauthSecrets, /Missing: GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN/);
  process.env.GOOGLE_OAUTH_CLIENT_SECRET = "s";
  process.env.GOOGLE_OAUTH_REFRESH_TOKEN = "r";
  process.env.GOOGLE_OAUTH_TOKEN_PATH = "no-such-folder/token.json";
  globalThis.fetch = reply(200, good);
  assert.equal((await (await getReadClient()).getAccessToken()).token, "hidden-access");
  assert.equal(existsSync("no-such-folder"), false);
});

test("only a genuine, current Access token for this application is let in", async () => {
  const team = "example.cloudflareaccess.com";
  const pair = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const find = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k", alg: "RS256" }] });
  const token = (o: { iss?: string; aud?: string; exp?: string | number; key?: CryptoKey; email?: string } = {}) =>
    new SignJWT({ email: o.email ?? "client@example.com" }).setProtectedHeader({ alg: "RS256", kid: "k" }).setIssuer(o.iss ?? `https://${team}`).setAudience(o.aud ?? "app").setExpirationTime(o.exp ?? "1h").sign(o.key ?? pair.privateKey);
  const who = (jwt: string | null, t: string | undefined = team, aud: string | undefined = "app") => verifyAccess(new Headers(jwt ? { "cf-access-jwt-assertion": jwt } : {}), t, aud, find);
  assert.equal(await who(await token()), "client@example.com");
  assert.equal(await who(null), null, "no token");
  assert.equal(await who("nonsense"), null);
  assert.equal(await who(await token({ key: other.privateKey })), null, "signed by someone else");
  assert.equal(await who(await token({ aud: "another-app" })), null);
  assert.equal(await who(await token({ iss: "https://evil.cloudflareaccess.com" })), null);
  assert.equal(await who(await token({ exp: Math.floor(Date.now() / 1000) - 600 })), null, "expired");
  assert.equal(await who(await token({ email: "" })), null, "no person");
  assert.equal(await verifyAccess(new Headers({ "cf-access-jwt-assertion": await token() }), undefined, "app", find), null, "not configured");
  assert.equal(await verifyAccess(new Headers({ "cf-access-jwt-assertion": await token() }), team, undefined, find), null, "not configured");
  assert.equal(await who(await token(), "evil.com/x.cloudflareaccess.com"), null);
});

test("hosted, a finished result is shared but unfinished work and failures are not", async () => {
  const cache = new LruCache<Promise<number>>(2, true);
  let finish: (n: number) => void = () => {};
  const first = cache.get("v|a", () => new Promise((r) => (finish = r)));
  let second = 0;
  await cache.get("v|a", async () => (second = 2));
  assert.equal(second, 2, "a second visitor does not wait for the first");
  finish(1);
  assert.equal(await first, 1);
  assert.equal(await cache.get("v|a", () => assert.fail("kept")), 1);
  await assert.rejects(cache.get("v|b", async () => Promise.reject(new Error("x"))));
  assert.equal(await cache.get("v|b", async () => 5), 5);
});

test("a snapshot becomes visible only through its manifest, and only old versions are removed", () => {
  const manifest = { version: "a".repeat(16), files: ["x.json", "index-1/y.json"] } as Manifest;
  const { files, pointer } = snapshotUpload(manifest, (f) => `content of ${f}`);
  assert.ok(files.every((f) => f.key.startsWith(`snapshots/${manifest.version}/`)), "uploading files changes nothing clients see");
  assert.equal(pointer.key, "snapshots/manifest.json");
  assert.equal(files.at(-1)!.value, pointer.value);
  const [now, before, old] = ["a", "b", "c"].map((c) => c.repeat(16));
  const stored = [`snapshots/${now}/x`, `snapshots/${before}/x`, `snapshots/${old}/x`, "snapshots/manifest.json", "something-else"];
  assert.deepEqual(expiredKeys(stored, [now, before]), [`snapshots/${old}/x`]);
});

test("custom periods can live in a private store, and damaged entries are ignored", async () => {
  const { kvStore, batchRunReports } = await import("../src/lib/custom-periods/adapters");
  const kept = new Map<string, string>();
  const store = kvStore(async () => ({ get: async (k) => kept.get(k) ?? null, put: async (k, v) => void kept.set(k, v) }));
  const saved: Saved = { key: "0".repeat(32), definition: "acquisition_users", family: "f", part: "p", start: "2026-11-01", end: "2026-11-02", retrievedAt: "2026-12-01T00:00:00Z", values: [["india", "direct", 3]] };
  await store.put(saved);
  assert.deepEqual(await store.get(saved.key), saved);
  kept.set(saved.key, "{half");
  assert.equal(await store.get(saved.key), null);
  assert.equal(await store.get("../secrets"), null);
  const denied = await batchRunReports("properties/1", "hidden-access", [], reply(403, { error: { message: "No access" } })).catch((e) => e);
  assert.equal(describeError(denied).kind, "permission");
  assert.doesNotMatch(JSON.stringify([denied.message, denied]), /hidden/);
});

test("the weekly workflow is off, keeps secrets out of view and releases in a safe order", () => {
  const text = readFileSync(".github/workflows/weekly.yml", "utf8");
  assert.doesNotMatch(text, /^\s*(schedule:|- cron:)/m, "no active schedule");
  assert.match(text, /if: vars\.AUTOMATION_ENABLED == 'true'/);
  assert.match(text, /GOOGLE_READ_AUTH: oauth/);
  const order = ["auth:check", "state.tgz --namespace", "extract -- --weekly", "build:data", "check:release\n", "publish:sheets", "bulk put", "kv key put snapshots/manifest.json", "check:release -- --done"].map((s) => text.indexOf(s));
  assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), order.join());
  for (const line of text.split("\n")) if (/secrets\./.test(line)) assert.match(line, /^\s+[A-Z0-9_]+: \$\{\{ secrets\.[A-Z0-9_]+ \}\}$/, "secrets only ever become environment variables");
});

test.after(() => rmSync("no-such-folder", { recursive: true, force: true }));

test("the hosting settings keep every request behind the access check, on the free plan", () => {
  const settings = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
  assert.equal(settings.assets.run_worker_first, true);
  assert.equal(settings.preview_urls, false);
  assert.deepEqual(settings.migrations.map((m: { new_sqlite_classes: string[] }) => m.new_sqlite_classes), [["Dashboard"]]);
  const worker = readFileSync("cloudflare/worker.mjs", "utf8");
  const page = worker.slice(worker.indexOf("class Dashboard"));
  assert.ok(page.indexOf("verifyAccess(") < page.indexOf("ASSETS.fetch(") && page.indexOf("verifyAccess(") < page.indexOf("openNext.fetch("));
});
