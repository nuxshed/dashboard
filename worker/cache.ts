/**
 * Two-level cache for merged upstream data: a per-isolate memory map (works
 * everywhere, including *.workers.dev) backed by the colo Cache API (shared
 * across isolates when the Worker runs on a custom domain).
 */
const memory = new Map<string, { expires: number; value: unknown }>();
const ORIGIN = "https://cache.dashboard.internal/";

export async function cached<T>(key: string, ttlSeconds: number, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = memory.get(key);
  if (hit && hit.expires > now) return hit.value as T;

  const cache = await colo();
  const req = new Request(ORIGIN + key);
  const stored = cache && (await cache.match(req));
  if (stored) {
    const value = (await stored.json()) as T;
    memory.set(key, { expires: now + ttlSeconds * 1000, value });
    return value;
  }

  const value = await load();
  memory.set(key, { expires: now + ttlSeconds * 1000, value });
  if (cache) {
    const res = new Response(JSON.stringify(value), {
      headers: { "content-type": "application/json", "cache-control": `max-age=${ttlSeconds}` },
    });
    await cache.put(req, res).catch(() => {});
  }
  return value;
}

export async function invalidate(key: string): Promise<void> {
  memory.delete(key);
  const cache = await colo();
  if (cache) await cache.delete(new Request(ORIGIN + key)).catch(() => false);
}

async function colo(): Promise<Cache | null> {
  return typeof caches === "undefined" ? null : caches.default;
}
