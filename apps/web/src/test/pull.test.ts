import type { PullResponse } from '@diyaf/shared';
import { db, getMeta, setMeta } from '../db/dexie';
import { catalogRepo, floorRepo, staffRepo } from '../db/repos';
import { useDeviceStore } from '../stores/device-store';
import { PULL_LOCK, __resetPullForTests, pullOnce } from '../sync/pull';
import { setDeviceRevokedHandler } from '../sync/revoked';
import { useSyncStatus } from '../sync/status';
import { warmImageCache, IMAGE_CACHE } from '../sync/image-cache';
import { TOKEN, counts, emptyEntities, fullPull, ids, item, json, resetAll } from './sync-fixtures';

type FetchArgs = [string, RequestInit | undefined];

function mockFetch(...responses: (PullResponse | Response | Error)[]) {
  const fn = vi.fn((..._args: FetchArgs) => {
    const next = responses.shift();
    if (!next) return Promise.reject(new TypeError('no more responses'));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next instanceof Response ? next : json(next));
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const incremental = (over: Partial<PullResponse> = {}): PullResponse => ({
  cursor: 'v1:9',
  reset: false,
  serverTime: '2026-11-19T10:05:00.000Z',
  entities: emptyEntities(),
  tombstones: {},
  ...over,
});

describe('pullOnce', () => {
  beforeEach(async () => {
    await resetAll();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('full pull populates every REF store and stores the cursor', async () => {
    const fetch = mockFetch(fullPull());
    const res = await pullOnce();
    expect(res).toMatchObject({ status: 'applied', reset: true, cursor: 'v1:5', upserts: 12 });

    const c = await counts();
    expect(Object.values(c).every((n) => n === 1)).toBe(true);
    expect(await getMeta('pullCursor')).toBe('v1:5');

    // First pull has no cursor and authenticates with the device token.
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe('/api/v1/sync/pull');
    expect((init?.headers as Record<string, string>).Authorization).toBe(`Bearer ${TOKEN}`);

    const s = useSyncStatus.getState();
    expect(s.pulling).toBe(false);
    expect(s.error).toBeNull();
    expect(s.lastPulledAt).not.toBeNull();

    // Repos read what the pull wrote.
    expect((await catalogRepo.listItemsByCategory(ids.category)).map((i) => i.id)).toEqual([
      ids.item,
    ]);
    const groups = await catalogRepo.modifierGroupsForItem(ids.item);
    expect(groups[0]?.modifiers.map((m) => m.id)).toEqual([ids.modifier]);
    expect((await floorRepo.listTablesByArea(ids.area)).map((t) => t.name)).toEqual(['T1']);
  });

  it('incremental pull sends the cursor and applies upserts and tombstones', async () => {
    const fetch = mockFetch(
      fullPull(),
      incremental({
        entities: {
          ...emptyEntities(),
          items: [item({ price: 1800, version: 2 }), item({ id: ids.item2, nameEn: 'Falafel' })],
        },
        tombstones: { modifiers: [ids.modifier], tables: [ids.table] },
      }),
    );
    await pullOnce();
    const res = await pullOnce();
    expect(res).toMatchObject({ status: 'applied', reset: false, upserts: 2, deletes: 2 });
    expect(fetch.mock.calls[1]![0]).toBe('/api/v1/sync/pull?cursor=v1%3A5');

    expect((await db.items.get(ids.item))?.price).toBe(1800);
    expect(await db.items.count()).toBe(2);
    expect(await db.modifiers.get(ids.modifier)).toBeUndefined();
    expect(await db.diningTables.get(ids.table)).toBeUndefined();
    // untouched rows stay
    expect(await db.categories.get(ids.category)).toBeDefined();
    expect(await getMeta('pullCursor')).toBe('v1:9');
  });

  it('reset clears every REF store before refilling', async () => {
    const stale = fullPull();
    stale.entities.items.push(item({ id: ids.item2 }));
    const fresh = fullPull({ cursor: 'v1:2' });
    fresh.entities.tables = [];
    mockFetch(stale, fresh);
    await pullOnce();
    expect(await db.items.count()).toBe(2);

    const res = await pullOnce();
    expect(res).toMatchObject({ status: 'applied', reset: true, cursor: 'v1:2' });
    expect(await db.items.count()).toBe(1);
    expect(await db.items.get(ids.item2)).toBeUndefined();
    expect(await db.diningTables.count()).toBe(0);
    expect(await getMeta('pullCursor')).toBe('v1:2');
  });

  it('does not advance the cursor or keep partial writes when applying throws', async () => {
    mockFetch(
      fullPull(),
      incremental({
        entities: {
          ...emptyEntities(),
          categories: [{ ...fullPull().entities.categories[0]!, nameEn: 'CHANGED', version: 2 }],
          items: [item({ price: 9999, version: 2 })],
        },
      }),
      incremental({
        entities: { ...emptyEntities(), items: [item({ price: 9999, version: 2 })] },
      }),
    );
    await pullOnce();

    // Items are applied after categories: fail there, mid-transaction.
    const spy = vi
      .spyOn(db.table('items'), 'bulkPut')
      .mockRejectedValueOnce(new Error('disk full'));
    await expect(pullOnce()).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect(spy).toHaveBeenCalledTimes(1);

    expect(await getMeta('pullCursor')).toBe('v1:5');
    expect((await db.categories.get(ids.category))?.nameEn).toBe('Sandwiches'); // rolled back
    expect((await db.items.get(ids.item))?.price).toBe(1500);
    expect(useSyncStatus.getState().error?.message).toBe('disk full');

    // The retry re-sends the old cursor and then succeeds.
    spy.mockRestore();
    const fetch = vi.mocked(globalThis.fetch);
    await pullOnce();
    expect(fetch.mock.calls[2]![0]).toBe('/api/v1/sync/pull?cursor=v1%3A5');
    expect((await db.items.get(ids.item))?.price).toBe(9999);
    expect(await getMeta('pullCursor')).toBe('v1:9');
    expect(useSyncStatus.getState().error).toBeNull();
  });

  it('rejects a response that breaks the contract without touching the store', async () => {
    mockFetch(json({ cursor: 'v1:1', reset: true }));
    await expect(pullOnce()).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect(await getMeta('pullCursor')).toBeUndefined();
    expect(await db.items.count()).toBe(0);
  });

  it('concurrent calls share one request (no overlap)', async () => {
    let release!: (r: Response) => void;
    const fetch = vi.fn(() => new Promise<Response>((r) => (release = r)));
    vi.stubGlobal('fetch', fetch);
    const a = pullOnce();
    const b = pullOnce();
    expect(a).toBe(b);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    release(json(fullPull()));
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra).toEqual(rb);
    expect(fetch).toHaveBeenCalledTimes(1);

    // After it settles, a new call makes a new request.
    fetch.mockImplementationOnce(() => Promise.resolve(json(incremental())));
    await pullOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('runs inside the diyaf-pull Web Lock, so pulls from two tabs never overlap', async () => {
    let held = false;
    let chain: Promise<unknown> = Promise.resolve();
    // A queueing exclusive lock, like navigator.locks.request(name, cb).
    const request = vi.fn((_name: string, cb: () => Promise<unknown>) => {
      const run = chain.then(async () => {
        held = true;
        try {
          return await cb();
        } finally {
          held = false;
        }
      });
      chain = run.catch(() => undefined);
      return run;
    });
    vi.stubGlobal('navigator', { onLine: true, locks: { request } });
    let active = 0;
    let maxActive = 0;
    const queue = [fullPull(), incremental()];
    const fetch = vi.fn(async () => {
      expect(held).toBe(true); // the request is made while holding the lock
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return json(queue.shift());
    });
    vi.stubGlobal('fetch', fetch);

    const tabA = pullOnce();
    __resetPullForTests(); // a second tab does not share this tab's in-flight promise
    const tabB = pullOnce();
    expect(tabA).not.toBe(tabB);
    const [a, b] = await Promise.all([tabA, tabB]);
    expect(request.mock.calls.map((c) => c[0])).toEqual([PULL_LOCK, PULL_LOCK]);
    expect(maxActive).toBe(1);
    expect(a).toMatchObject({ status: 'applied', cursor: 'v1:5' });
    // B ran after A committed, so it sent A's cursor
    expect(b).toMatchObject({ status: 'applied', cursor: 'v1:9' });
    expect((fetch.mock.calls[1] as unknown as FetchArgs)[0]).toBe(
      '/api/v1/sync/pull?cursor=v1%3A5',
    );
  });

  it('drops a response when another tab advanced the cursor meanwhile', async () => {
    let release!: (r: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (release = r))),
    );
    const p = pullOnce();
    await vi.waitFor(() => expect(release).toBeDefined());
    await setMeta('pullCursor', 'v1:42');
    release(json(fullPull()));
    expect(await p).toEqual({ status: 'skipped', reason: 'superseded' });
    expect(await db.items.count()).toBe(0);
    expect(await getMeta('pullCursor')).toBe('v1:42');
  });

  it('skips without a request when offline or unregistered', async () => {
    const fetch = mockFetch(fullPull());
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    expect(await pullOnce()).toEqual({ status: 'skipped', reason: 'offline' });
    vi.restoreAllMocks();
    await useDeviceStore.getState().forget();
    expect(await pullOnce()).toEqual({ status: 'skipped', reason: 'no-device' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('offline → online: a network failure is recorded, the next pull recovers', async () => {
    mockFetch(new TypeError('Failed to fetch'), fullPull());
    await expect(pullOnce()).rejects.toMatchObject({ code: 'NETWORK' });
    expect(useSyncStatus.getState()).toMatchObject({ online: false, pulling: false });
    expect(await getMeta('pullCursor')).toBeUndefined();

    await pullOnce();
    expect(useSyncStatus.getState()).toMatchObject({ online: true, error: null });
    expect(await staffRepo.listPinStaff()).toHaveLength(1);
  });

  it('DEVICE_REVOKED clears the device binding and REF data but keeps unsynced DEV data', async () => {
    const onRevoked = vi.fn();
    setDeviceRevokedHandler(onRevoked);
    mockFetch(fullPull(), json({ error: { code: 'DEVICE_REVOKED', message: 'revoked' } }, 401));
    await pullOnce();
    await db.outbox.put({
      opId: '01900000-0000-7000-8000-0000000000ff',
      entity: 'order',
      action: 'upsert',
      payload: {},
      clientTs: '2026-11-19T10:00:00.000Z',
      attempts: 0,
      lastError: null,
    });
    await setMeta('invoiceChain', { lastCounter: 7, lastHash: 'h7' });

    expect(await pullOnce()).toEqual({ status: 'revoked' });
    expect(onRevoked).toHaveBeenCalledTimes(1);
    expect(useDeviceStore.getState().deviceToken).toBeNull();
    expect(useSyncStatus.getState().revoked).toBe(true);
    expect(await getMeta('deviceToken')).toBeUndefined();
    expect(await getMeta('pullCursor')).toBeUndefined();
    expect(Object.values(await counts()).every((n) => n === 0)).toBe(true);
    // unsynced data survives
    expect(await db.outbox.count()).toBe(1);
    expect(await getMeta('invoiceChain')).toEqual({ lastCounter: 7, lastHash: 'h7' });
    setDeviceRevokedHandler(() => undefined);
  });

  it('re-registering clears REF data and the cursor so the next pull is a full one', async () => {
    mockFetch(fullPull());
    await pullOnce();
    await useDeviceStore.getState().register(
      'dvt_other',
      { id: ids.device, code: 'P02', name: 'x', type: 'pos' },
      {
        lastCounter: 0,
        lastHash: 'pih',
      },
    );
    expect(await getMeta('pullCursor')).toBeUndefined();
    expect(await db.items.count()).toBe(0);
    expect(await getMeta('invoiceChain')).toEqual({ lastCounter: 0, lastHash: 'pih' });
  });
});

describe('warmImageCache', () => {
  beforeEach(async () => {
    await resetAll();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('fetches referenced upload images once and caches them', async () => {
    const store = new Map<string, Response>();
    const cache = {
      match: vi.fn((u: string) => Promise.resolve(store.get(u))),
      put: vi.fn((u: string, r: Response) => {
        store.set(u, r);
        return Promise.resolve();
      }),
    };
    const open = vi.fn(() => Promise.resolve(cache));
    vi.stubGlobal('caches', { open });

    const pull = fullPull();
    pull.entities.items.push(item({ id: ids.item2, imageUrl: 'https://evil.example/x.png' }));
    const fetch = vi.fn((url: string, _init?: RequestInit) =>
      Promise.resolve(url.startsWith('/uploads/') ? new Response('img') : json(pull)),
    );
    vi.stubGlobal('fetch', fetch);
    await pullOnce(); // also kicks off a background warm-up; wait for it to finish
    await vi.waitFor(() => expect(cache.put).toHaveBeenCalledTimes(3));
    expect(open).toHaveBeenCalledWith(IMAGE_CACHE);

    const imageCalls = fetch.mock.calls.map((c) => c[0]).filter((u) => u.startsWith('/uploads/'));
    expect(imageCalls.sort()).toEqual(
      [
        `/uploads/${ids.tenant}/logo.png`,
        `/uploads/${ids.tenant}/sandwiches.jpg`,
        `/uploads/${ids.tenant}/shawarma.jpg`,
      ].sort(),
    );
    expect(fetch.mock.calls.some((c) => c[0].startsWith('https://'))).toBe(false);

    // Second run: everything is cached, nothing is fetched.
    fetch.mockClear();
    expect(await warmImageCache()).toEqual({ fetched: 0, cached: 3 });
    expect(fetch).not.toHaveBeenCalled();
  });
});
