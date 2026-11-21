import { useTranslation } from 'react-i18next';
import { Amount } from '../../components/ui/Amount';
import { Button } from '../../components/ui/Button';
import { CountBadge } from '../../components/ui/PageHeader';
import { Icon } from '../../components/ui/icons';
import { useCartStore } from './cart/cart-store';
import { useCartTotals } from './cart/useCartTotals';

/**
 * Phone sell screen: the sticky bar under the items (ARCHITECTURE 15.8.8). One primary button with
 * the item count and the total (shared `computeOrderTotals` through useCartTotals); it always opens
 * the cart sheet, even for an empty cart, so the order type and table can be set first.
 */
export function CartBar({ onOpen }: { onOpen: () => void }) {
  const { t } = useTranslation();
  const lines = useCartStore((s) => s.lines);
  const status = useCartStore((s) => s.status);
  const { totals } = useCartTotals();
  const count = lines.reduce((n, l) => n + l.qty, 0);
  return (
    <div
      data-testid="cart-bar"
      className="shrink-0 border-t border-line bg-white px-3 pt-2 pb-[max(0.5rem,var(--content-safe-bottom,0px))] shadow-bar"
    >
      <Button size="lg" className="w-full" onClick={onOpen}>
        <Icon name="cart" />
        <CountBadge count={count} onPrimary />
        <span>
          {t('pos.cart.view')}
          {(status === 'held' || status === 'billed') && ` · ${t(`pos.orders.status.${status}`)}`}
        </span>
        <span aria-hidden>·</span>
        <span data-testid="cart-bar-total">
          <Amount halalas={totals?.total ?? 0} />
        </span>
      </Button>
    </div>
  );
}
