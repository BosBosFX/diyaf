import { useTranslation } from 'react-i18next';
import type { OrderKitchenState } from '@diyaf/shared';
import { Badge, type BadgeTone } from '../../components/ui/Badge';

const tone: Record<Exclude<OrderKitchenState, 'none'>, BadgeTone> = {
  new: 'gray',
  preparing: 'sand',
  ready: 'green',
};

/** Kitchen state chip for the POS (orders list, table tiles, cart header). Nothing for 'none'. */
export function KitchenBadge({ state }: { state: OrderKitchenState | undefined | null }) {
  const { t } = useTranslation();
  if (!state || state === 'none') return null;
  return (
    <span data-testid="kitchen-badge" data-state={state}>
      <Badge tone={tone[state]}>{t(`pos.kitchen.${state}`)}</Badge>
    </span>
  );
}
