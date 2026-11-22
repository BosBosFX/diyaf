import { useEffect } from 'react';
import { create } from 'zustand';
import { kitchenSnapshotEventSchema, kitchenStatusEventSchema } from '@diyaf/shared';
import { kitchenRepo } from '../db/repos/kitchen';
import type { ApiError } from '../lib/api-client';
import { connectSse, type SseConnection, type SseMessage, type SseState } from '../lib/sse';
import { useDeviceStore } from '../stores/device-store';
import { accessBlockedCode, markAccessBlocked } from './access-blocked';
import { handleDeviceRevoked, isDeviceAuthLost } from './revoked';

/*
 * POS kitchen feed (M3.0 contract; offline-sync-engineer, M3.3b). ARCHITECTURE §12.2, #88.
 * While the POS shell is mounted and the device is a POS, keeps ONE `GET /kds/stream`
 * (lib/sse.ts, device token) open:
 *  - `kitchen_snapshot` (on every (re)connect) → kitchenRepo.applyKitchenStatuses(orders):
 *    badges update silently, NO toasts (offline catch-up must not flood the cashier);
 *  - `kitchen_status` → kitchenRepo.applyKitchenStatuses([event]); each `becameReady` entry is
 *    passed to subscribeKitchenReady listeners (the screen shows the toast "P01-7 ready");
 *  - offline (OS offline or server unreachable, §14.11) → the stream stops (lib/sse 'offline');
 *    back online it reconnects and the snapshot resyncs; 'unauthorized' with a 401
 *    DEVICE_REVOKED/UNAUTHENTICATED from the server (isDeviceAuthLost, #118) → handleDeviceRevoked();
 *    'unauthorized' with a 403 TENANT_SUSPENDED/BRANCH_INACTIVE (§20.4) → markAccessBlocked() (the
 *    binding is kept; lib/sse reconnects when the block clears).
 * Payloads are parsed with kitchenSnapshotEventSchema / kitchenStatusEventSchema; invalid ones
 * are ignored. Other event names are ignored.
 * M6 X2 (#130): `servedAt` (absent ≡ null) is copied like readyAt by both events. There is no
 * notice for served, and an order that is already fully served when it turns ready raises none.
 */

export interface KitchenReadyNotice {
  orderId: string;
  /** 'P01-7'. */
  ticketLabel: string;
  tableId: string | null;
  readyAt: string;
}

export interface KitchenFeedState {
  connection: SseState;
  /** ISO time of the last applied snapshot (device clock). */
  lastSnapshotAt: string | null;
}

/** Written only by this module. */
export const useKitchenFeedStatus = create<KitchenFeedState>(() => ({
  connection: 'closed',
  lastSnapshotAt: null,
}));

let refCount = 0;
let conn: SseConnection | null = null;
let unsubscribeDevice: (() => void) | null = null;
/** Applies run one after another in arrival order (a snapshot lands before later events). */
let chain: Promise<void> = Promise.resolve();
/** Bumped when the feed closes: queued applies of a closed feed still write, but never notify. */
let epoch = 0;
const readyListeners = new Set<(notice: KitchenReadyNotice) => void>();

function parseJson(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

function enqueue(task: () => Promise<void>): Promise<void> {
  chain = chain.then(task).catch((e: unknown) => {
    console.error('[kitchen-feed] apply failed', e);
  });
  return chain;
}

function notify(notices: KitchenReadyNotice[], myEpoch: number): void {
  if (myEpoch !== epoch) return;
  for (const n of notices) {
    for (const l of [...readyListeners]) {
      try {
        l(n);
      } catch (e) {
        console.error('[kitchen-feed] ready listener failed', e);
      }
    }
  }
}

function handleMessage(msg: SseMessage): void {
  if (msg.event === 'kitchen_snapshot') {
    const r = kitchenSnapshotEventSchema.safeParse(parseJson(msg.data));
    if (!r.success) {
      console.warn('[kitchen-feed] ignored kitchen_snapshot: invalid payload');
      return;
    }
    void enqueue(async () => {
      await kitchenRepo.applyKitchenStatuses(r.data.orders); // silent resync, no toasts
      useKitchenFeedStatus.setState({ lastSnapshotAt: new Date().toISOString() });
    });
    return;
  }
  if (msg.event === 'kitchen_status') {
    const r = kitchenStatusEventSchema.safeParse(parseJson(msg.data));
    if (!r.success) {
      console.warn('[kitchen-feed] ignored kitchen_status: invalid payload');
      return;
    }
    const myEpoch = epoch;
    void enqueue(async () => {
      const res = await kitchenRepo.applyKitchenStatuses([r.data]);
      notify(res.becameReady, myEpoch);
    });
  }
  // hello and KDS events are ignored
}

function onState(state: SseState, info: { attempt: number; error?: ApiError }): void {
  useKitchenFeedStatus.setState({ connection: state });
  if (state !== 'unauthorized') return;
  // 403 TENANT_SUSPENDED / BRANCH_INACTIVE (§20.4): blocked, never revoked; lib/sse resumes the
  // stream when the block clears.
  const blocked = accessBlockedCode(info.error);
  if (blocked) {
    markAccessBlocked(blocked);
    return;
  }
  // A missing token is reported as a local 401 too: only a bound device can lose its auth.
  if (isDeviceAuthLost(info.error) && useDeviceStore.getState().deviceToken) {
    void handleDeviceRevoked();
  }
}

function openFeed(): void {
  useKitchenFeedStatus.setState({ connection: 'connecting' });
  conn = connectSse({
    path: '/kds/stream?view=pos',
    getToken: () => useDeviceStore.getState().deviceToken,
    onMessage: handleMessage,
    onStateChange: onState,
  });
  let token = useDeviceStore.getState().deviceToken;
  unsubscribeDevice = useDeviceStore.subscribe((d) => {
    if (d.deviceToken === token) return;
    token = d.deviceToken;
    if (token) conn?.reconnectNow();
  });
}

function closeFeed(): void {
  epoch++;
  conn?.close();
  conn = null;
  unsubscribeDevice?.();
  unsubscribeDevice = null;
  useKitchenFeedStatus.setState({ connection: 'closed' });
}

const noop = () => undefined;

/** Opens (or joins) the stream; ref-counted release. No-op (returns a no-op) on a KDS device. */
export function startKitchenFeed(): () => void {
  if (useDeviceStore.getState().info?.type === 'kds') return noop;
  refCount++;
  if (refCount === 1) openFeed();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    refCount--;
    if (refCount === 0) closeFeed();
  };
}

/** Hook for PosLayout: startKitchenFeed() on mount, release on unmount. */
export function useKitchenFeed(): void {
  useEffect(() => startKitchenFeed(), []);
}

/** Live "order became ready" notices (never from snapshots). Returns unsubscribe. */
export function subscribeKitchenReady(listener: (notice: KitchenReadyNotice) => void): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

/** Resolves when every queued apply has finished (tests, and callers that need settled Dexie). */
export function kitchenFeedIdle(): Promise<void> {
  return chain;
}

/** Test helper. */
export function __resetKitchenFeedForTests(): void {
  closeFeed();
  refCount = 0;
  readyListeners.clear();
  chain = Promise.resolve();
  useKitchenFeedStatus.setState({ connection: 'closed', lastSnapshotAt: null });
}
