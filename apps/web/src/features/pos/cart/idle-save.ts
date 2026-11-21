import { flushDraft } from './flush';
import { useCartStore } from './cart-store';

/**
 * X1 (#136): the `BeforeIdleLock` hook body of the sell screen. A dirty, non-empty, still-open
 * draft is persisted with the same auto-save as leaving the screen (decision #54); the returned
 * path reopens that order after the PIN. Nothing to save, or a failed save (the draft then stays
 * in the store), returns nothing so the lock keeps the current location.
 */
export async function saveDraftBeforeIdleLock(
  userId: string | undefined,
): Promise<string | undefined> {
  const s = useCartStore.getState();
  const savable =
    !!s.orderId && s.dirty && s.lines.length > 0 && (s.status === null || s.status === 'open');
  if (!savable) return undefined;
  const id = s.orderId!;
  const saved = await flushDraft(userId);
  return saved ? `/pos/order/${id}` : undefined;
}
