/*
 * M6 X4 (decision #131, ARCHITECTURE §15.4): preset discount reasons. Constant bilingual data
 * (no tenant setting, no back-office screen, no i18n keys: one source for what is shown and what
 * is stored). The cashier may still type any reason. Owner of the helper: accounting-zatca-specialist.
 *
 * STORAGE IS UNCHANGED: orders.discount_reason / order_lines.discount_reason stay free text
 * (REASON_MAX). A chosen preset is stored as its label in the UI language at the time of choice
 * (e.g. 'ضيف مميز' or 'VIP guest'); discountReasonLabel() shows either form in the current language.
 */

export const DISCOUNT_REASON_PRESETS = [
  { key: 'vip_guest', ar: 'ضيف مميز', en: 'VIP guest' },
  { key: 'staff_meal', ar: 'وجبة موظف', en: 'Staff meal' },
  { key: 'service_delay', ar: 'تعويض عن تأخير', en: 'Delay compensation' },
  { key: 'customer_complaint', ar: 'شكوى عميل', en: 'Customer complaint' },
  { key: 'promotion', ar: 'عرض ترويجي', en: 'Promotion' },
  { key: 'manager_discretion', ar: 'تقدير المدير', en: 'Manager discretion' },
] as const;

export type DiscountReasonPresetKey = (typeof DISCOUNT_REASON_PRESETS)[number]['key'];

/**
 * The preset whose `ar` or `en` label equals `reason` after trimming (exact, case-sensitive for
 * Arabic, case-insensitive for English), else null.
 */
export function findDiscountReasonPreset(
  reason: string,
): (typeof DISCOUNT_REASON_PRESETS)[number] | null {
  if (typeof reason !== 'string') return null;
  const trimmed = reason.trim();
  if (trimmed === '') return null;
  const lower = trimmed.toLowerCase();
  return (
    DISCOUNT_REASON_PRESETS.find((p) => p.ar === trimmed || p.en.toLowerCase() === lower) ?? null
  );
}

/**
 * Display text of a stored reason: a preset (in either language) → its label in `lang`;
 * anything else → the stored text unchanged.
 */
export function discountReasonLabel(reason: string, lang: 'ar' | 'en'): string {
  const preset = findDiscountReasonPreset(reason);
  return preset ? preset[lang === 'en' ? 'en' : 'ar'] : reason;
}
