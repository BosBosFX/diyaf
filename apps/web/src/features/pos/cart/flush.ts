import { salesRepo } from '../../../db/repos';
import { useCartStore } from './cart-store';

let pending: Promise<boolean> = Promise.resolve(true);

/**
 * Leaving the sell screen with a dirty, non-empty draft persists it (§11.3). Resolves true when
 * the cart was saved or had nothing to save (it is then cleared). On failure (approval needed,
 * stale order, …) the draft STAYS in the store so the cashier never loses it; resolves false and
 * reports the error code through `onError`.
 */
export function flushDraft(
  userId: string | undefined,
  onError?: (code: string) => void,
): Promise<boolean> {
  pending = pending.then(async () => {
    const s = useCartStore.getState();
    const savable =
      !!s.orderId && s.dirty && s.lines.length > 0 && (s.status === null || s.status === 'open');
    if (savable) {
      if (!userId) return false;
      try {
        await salesRepo.saveOrder({
          orderId: s.orderId!,
          expectedVersion: s.expectedVersion,
          header: s.header,
          lines: s.lines,
          userId,
        });
      } catch (e) {
        onError?.(
          e instanceof Error && 'code' in e ? String((e as { code: unknown }).code) : 'UNKNOWN',
        );
        return false;
      }
    }
    useCartStore.getState().reset();
    return true;
  });
  return pending;
}
