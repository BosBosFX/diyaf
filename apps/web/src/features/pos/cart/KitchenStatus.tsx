import { useTranslation } from 'react-i18next';
import type { OrderKitchenSummary } from '@diyaf/shared';
import { Badge } from '../../../components/ui/Badge';
import { KitchenBadge } from '../../kds/KitchenBadge';

/**
 * Kitchen chip of one order for the POS (cart header, table tiles). X2 (#130): when every sent
 * line was served (`summary.servedAt`) it shows "Served" (green) instead of "Ready".
 */
export function KitchenStatus({ summary }: { summary: OrderKitchenSummary | null | undefined }) {
  const { t } = useTranslation();
  if (summary?.servedAt) {
    return (
      <span data-testid="kitchen-badge" data-state="served">
        <Badge tone="green">{t('pos.kitchen.served')}</Badge>
      </span>
    );
  }
  return <KitchenBadge state={summary?.state} />;
}
