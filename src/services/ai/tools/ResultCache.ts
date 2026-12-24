/**
 * In-memory cache with TTL (Time-To-Live).
 *
 * Prevents duplicate fetches during a single generation session.
 * For example, if 60 questions about "Russian History" all trigger
 * the same Wikipedia article, the second+ calls return from cache.
 *
 * Not persisted across page reloads — intentionally ephemeral.
 */
export class ResultCache {
  private readonly store = new Map<string, { value: string; expires: number }>();

  /** Default TTL: 5 minutes. */
  private readonly defaultTtlMs: number;

  constructor(defaultTtlMs = 5 * 60 * 1000) {
    this.defaultTtlMs = defaultTtlMs;
  }

  /** Get a cached value, or null if missing/expired. */
  get(key: string): string | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expires) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  /** Store a value with optional TTL override. */
  set(key: string, value: string, ttlMs?: number): void {
    this.store.set(key, {
      value,
      expires: Date.now() + (ttlMs ?? this.defaultTtlMs),
    });
  }

  /**
   * Cache-through helper: returns cached value if available,
   * otherwise calls `fn`, caches the result, and returns it.
   *
   * Usage:
   *   const text = await cache.wrap(`wiki:${query}`, () => fetchWikipedia(query));
   */
  async wrap(key: string, fn: () => Promise<string>, ttlMs?: number): Promise<string> {
    const cached = this.get(key);
    if (cached !== null) return cached;

    const value = await fn();
    this.set(key, value, ttlMs);
    return value;
  }

  /** Remove all entries. */
  clear(): void {
    this.store.clear();
  }

  /** Number of entries (including potentially expired). */
  get size(): number {
    return this.store.size;
  }
}
