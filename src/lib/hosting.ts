/** Set while building for Cloudflare (next.config.ts), so code for the other place is left out of each build. */
export const hosted = process.env.HOSTED === "1";

export type PrivateStore = {
  get(key: string, options?: { cacheTtl?: number }): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
};

/** Workers KV. It has no public address: only this Worker can read it. */
export async function privateStore(name: "SNAPSHOT" | "PERIODS"): Promise<PrivateStore> {
  const { getCloudflareContext } = await import("@opennextjs/cloudflare");
  const store = (getCloudflareContext().env as unknown as Record<string, PrivateStore | undefined>)[name];
  if (!store) throw new Error(`The ${name} store is not connected.`);
  return store;
}
