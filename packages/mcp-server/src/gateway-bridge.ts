/**
 * SinapsAI Control Plane bridge (sinapsai v4.1.0).
 * Provides an in-process read TTL cache (for repeated MCP reads),
 * cache stats telemetry, and clean module availability discovery.
 */
export interface GatewayBridgeStatus {
  enabled: boolean;
  package: 'sinapsai';
  available: boolean;
  cache_entries: number;
  cache_hits: number;
  cache_misses: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class ReadResponseCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  hits = 0;
  misses = 0;

  constructor(private readonly defaultTtlMs = 15_000, private readonly maxEntries = 200) {}

  get<T>(key: string, now = Date.now()): T | null {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return null;
    }
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      this.misses += 1;
      return null;
    }
    this.hits += 1;
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs = this.defaultTtlMs, now = Date.now()): void {
    if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: now + ttlMs });
  }

  invalidate(prefix?: string): void {
    if (!prefix) {
      this.store.clear();
      return;
    }
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) this.store.delete(key);
    }
  }

  get size(): number {
    return this.store.size;
  }
}

export const sharedReadCache = new ReadResponseCache();

export async function getSinapsAiBridgeStatus(): Promise<GatewayBridgeStatus> {
  const enabled = process.env.SINAPSAI_ENABLE === 'true';
  let available = false;
  try {
    await import('sinapsai');
    available = true;
  } catch {
    available = false;
  }
  return {
    enabled,
    package: 'sinapsai',
    available,
    cache_entries: sharedReadCache.size,
    cache_hits: sharedReadCache.hits,
    cache_misses: sharedReadCache.misses,
  };
}
