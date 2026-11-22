import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { useTranslation } from 'react-i18next';
import { UNSAFE_DataRouterContext, useBlocker, type Blocker } from 'react-router';
import { useAuthStore } from '../../stores/auth-store';
import { ConfirmDialog } from '../ui/ConfirmDialog';

export interface UnsavedGuard {
  dirty: boolean;
  /** Let the next navigation through (call after a save, before navigate/close). */
  bypass(): void;
  /** True at once when clean; otherwise shows the Leave/Stay dialog. */
  confirmLeave(): Promise<boolean>;
}

/**
 * React Router keeps one active blocker, so there is ONE host (UnsavedGuardHost, mounted in
 * AdminLayout) and many registrations. M15-SPEC B8.
 */
const registry = new Set<{ current: boolean }>();
let bypassUntil = 0;
const BYPASS_MS = 1000;

const anyDirty = () => {
  for (const g of registry) if (g.current) return true;
  return false;
};
const consumeBypass = () => {
  const live = Date.now() < bypassUntil;
  bypassUntil = 0;
  return live;
};

// Pending programmatic leave requests (sheet close, branch switch).
let pending: Promise<boolean> | null = null;
let resolvePending: ((ok: boolean) => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};

function ask(): Promise<boolean> {
  if (!pending) {
    pending = new Promise<boolean>((resolve) => {
      resolvePending = (ok) => {
        pending = null;
        resolvePending = null;
        resolve(ok);
        emit();
      };
    });
    emit();
  }
  return pending;
}

/** For non-navigation context switches (branch scope): true at once when nothing is dirty. */
export function requestLeave(): Promise<boolean> {
  if (!anyDirty() || useAuthStore.getState().user === null) return Promise.resolve(true);
  return ask();
}

export function useUnsavedGuard(dirty: boolean): UnsavedGuard {
  const ref = useRef({ current: dirty });
  useLayoutEffect(() => {
    ref.current.current = dirty;
  });
  useLayoutEffect(() => {
    const entry = ref.current;
    registry.add(entry);
    return () => {
      registry.delete(entry);
    };
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const onUnload = (e: BeforeUnloadEvent) => {
      if (useAuthStore.getState().user === null) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [dirty]);

  return useMemo<UnsavedGuard>(
    () => ({
      dirty,
      bypass: () => {
        bypassUntil = Date.now() + BYPASS_MS;
      },
      confirmLeave: () => (ref.current.current ? requestLeave() : Promise.resolve(true)),
    }),
    [dirty],
  );
}

const EXEMPT = /^\/(login|device-revoked|blocked)(\/|$)/;

/** Mount once. Without a data router (component tests with MemoryRouter) only the dialog works. */
export function UnsavedGuardHost() {
  const dataRouter = useContext(UNSAFE_DataRouterContext);
  return dataRouter ? <HostWithBlocker /> : <HostDialog blocker={null} />;
}

function HostWithBlocker() {
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if (!anyDirty()) return false;
    if (consumeBypass()) return false;
    if (useAuthStore.getState().user === null) return false;
    if (EXEMPT.test(nextLocation.pathname)) return false;
    return (
      nextLocation.pathname !== currentLocation.pathname ||
      nextLocation.search !== currentLocation.search
    );
  });
  return <HostDialog blocker={blocker} />;
}

function HostDialog({ blocker }: { blocker: Blocker | null }) {
  const { t } = useTranslation();
  const asking = useSyncExternalStore(
    subscribe,
    () => pending !== null,
    () => false,
  );
  const blocked = blocker?.state === 'blocked';

  const stay = () => {
    if (blocker?.state === 'blocked') blocker.reset();
    resolvePending?.(false);
  };
  const leave = () => {
    if (blocker?.state === 'blocked') blocker.proceed();
    resolvePending?.(true);
  };

  return (
    <ConfirmDialog
      open={blocked || asking}
      title={t('form.leaveTitle')}
      body={t('form.leaveBody')}
      confirmLabel={t('form.leave')}
      cancelLabel={t('form.stay')}
      onConfirm={leave}
      onClose={stay}
      data-testid="unsaved-dialog"
    />
  );
}
