import type { TFunction } from 'i18next';
import type { DiscountType } from '@diyaf/shared';
import { discountReasonLabel } from '@diyaf/shared';
import { bpToPercentInput } from '../../../lib/format';

/** `خصم 20% · ضيف مميز` / `20% off · …`: a known preset reason shows in the current language. */
export function discountSummary(
  t: TFunction,
  lang: string,
  d: { type: DiscountType | null; value: number | null; reason: string | null },
): string {
  const reason = discountReasonLabel(d.reason ?? '', lang === 'en' ? 'en' : 'ar');
  if (d.type === 'percent' && d.value !== null) {
    // LRM-isolated so "20%" never reorders next to Arabic text.
    return t('pos.discount.summaryPercent', { pct: `⁦${bpToPercentInput(d.value)}%⁩`, reason });
  }
  return t('pos.discount.summaryAmount', { reason });
}
