import { useMemo } from 'react';
import { computeOrderTotals, type OrderTotals } from '@diyaf/shared';
import { useCartStore } from './cart-store';

/** Live totals from the shared function. `error` carries an OrderMathError code (invalid discount). */
export function useCartTotals(): { totals: OrderTotals | null; error: string | null } {
  const header = useCartStore((s) => s.header);
  const lines = useCartStore((s) => s.lines);
  return useMemo(() => {
    try {
      return { totals: computeOrderTotals(header, lines), error: null };
    } catch (e) {
      const code =
        e instanceof Error && 'code' in e ? String((e as { code: unknown }).code) : 'UNKNOWN';
      return { totals: null, error: code };
    }
  }, [header, lines]);
}
