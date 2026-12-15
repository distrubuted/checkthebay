// In-memory TTL cache with request de-duplication and stale-on-error fallback.
// If an upstream fails we keep serving the last good value (up to staleMaxMs)
// instead of blanking the app.

const store = new Map();

export async function cached(key, ttlMs, loader, { staleMaxMs = 6 * 60 * 60 * 1000 } = {}) {
  const now = Date.now();
  const entry = store.get(key);
  if (entry?.hasValue && entry.expiresAt > now) return entry.value;
  if (entry?.pending) return entry.pending;

  const pending = (async () => {
    try {
      const value = await loader();
      store.set(key, { hasValue: true, value, fetchedAt: Date.now(), expiresAt: Date.now() + ttlMs });
      return value;
    } catch (err) {
      if (entry?.hasValue && Date.now() - entry.fetchedAt < staleMaxMs) {
        console.warn(`[cache] ${key}: ${err.message}; serving stale value`);
        // Back off briefly before trying the upstream again.
        store.set(key, { ...entry, pending: null, expiresAt: Date.now() + Math.min(ttlMs, 60_000) });
        return entry.value;
      }
      if (entry?.hasValue) store.set(key, { ...entry, pending: null });
      else store.delete(key);
      throw err;
    }
  })();

  store.set(key, { ...(entry || {}), pending });
  return pending;
}

export function cacheStats() {
  const out = {};
  for (const [key, e] of store) {
    if (e.hasValue) out[key] = { fetchedAt: new Date(e.fetchedAt).toISOString() };
  }
  return out;
}

export function clearCache() {
  store.clear();
}
