/**
 * A cache with a fixed number of entries that drops whatever was used longest ago. It is only ever a
 * shortcut: losing an entry, or the whole process, costs time and never changes an answer, so it is safe
 * on hosts such as Cloudflare Workers where memory comes and goes.
 */
export class LruCache<V> {
  private readonly entries = new Map<string, unknown>();
  readonly stats = { hits: 0, misses: 0, evictions: 0 };

  /** `settledOnly`: keep finished results, never promises. Workers forbid one request waiting for another's. */
  constructor(
    private readonly limit: number,
    private readonly settledOnly = false,
  ) {}

  get(key: string, make: () => V): V {
    if (this.entries.has(key)) {
      const value = this.entries.get(key);
      this.stats.hits++;
      this.keep(key, value);
      return (this.settledOnly ? Promise.resolve(value) : value) as V;
    }
    this.stats.misses++;
    const value = make();
    if (this.settledOnly) {
      Promise.resolve(value).then((done) => this.keep(key, done), () => {});
      return value;
    }
    this.keep(key, value);
    // A failed read is not remembered, so the next request tries again.
    if (value instanceof Promise) value.catch(() => this.entries.get(key) === value && this.entries.delete(key));
    return value;
  }

  private keep(key: string, value: unknown) {
    this.entries.delete(key);
    this.entries.set(key, value);
    if (this.entries.size > this.limit) {
      this.entries.delete(this.entries.keys().next().value!);
      this.stats.evictions++;
    }
  }

  /** Drops everything that does not belong to one data version. Every key starts with its version. */
  keepOnly(version: string) {
    for (const key of [...this.entries.keys()]) if (!key.startsWith(`${version}|`)) this.entries.delete(key);
  }
  get size() {
    return this.entries.size;
  }
}
