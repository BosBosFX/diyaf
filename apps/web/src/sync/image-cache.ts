import { db } from '../db/dexie';

/** Must match the runtime cache name of the `/uploads/*` route in vite.config.ts. */
export const IMAGE_CACHE = 'diyaf-images';
const CONCURRENCY = 4;

/** Same-origin upload paths referenced by reference data (items, categories, tenant logo). */
export async function referencedImageUrls(): Promise<string[]> {
  const [items, categories, tenants] = await Promise.all([
    db.items.toArray(),
    db.categories.toArray(),
    db.tenant.toArray(),
  ]);
  const urls = new Set<string>();
  const add = (u: string | null | undefined) => {
    if (u && u.startsWith('/uploads/')) urls.add(u);
  };
  items.forEach((i) => add(i.imageUrl));
  categories.forEach((c) => add(c.imageUrl));
  tenants.forEach((t) => add(t.logoUrl));
  return [...urls];
}

/**
 * Fetch every referenced image that is not cached yet, so the menu shows images offline.
 * With an active service worker the fetch goes through its CacheFirst route (which also keeps
 * the expiration bookkeeping); without one (first visit) the response is put in the cache
 * directly. Best effort: never throws.
 */
export async function warmImageCache(): Promise<{ fetched: number; cached: number }> {
  const result = { fetched: 0, cached: 0 };
  if (typeof caches === 'undefined') return result;
  try {
    const urls = await referencedImageUrls();
    if (!urls.length) return result;
    const cache = await caches.open(IMAGE_CACHE);
    const viaSw = typeof navigator !== 'undefined' && !!navigator.serviceWorker?.controller;
    const queue = [...urls];
    const worker = async () => {
      for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
        try {
          if (await cache.match(url)) {
            result.cached++;
            continue;
          }
          const res = await fetch(url, { credentials: 'same-origin' });
          if (!res.ok) continue;
          if (!viaSw) await cache.put(url, res);
          result.fetched++;
        } catch {
          /* offline or quota: try again after the next pull */
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker));
  } catch {
    /* caches unavailable (private mode, insecure origin) */
  }
  return result;
}
