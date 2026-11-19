import { isSaudiMobile, type OrderHeaderDraft } from '@diyaf/shared';

/** Arabic-Indic (٠-٩) and Persian digits → Latin, so ٠٥٠… passes the Saudi mobile check. */
export function toLatinDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

export interface HeaderIssues {
  table: boolean;
  name: boolean;
  phone: boolean;
}

/** Order-type rules (decision #59): dine-in needs a table; delivery needs name AND a Saudi mobile. */
export function headerIssues(h: OrderHeaderDraft): HeaderIssues {
  const delivery = h.type === 'delivery';
  return {
    table: h.type === 'dine_in' && !h.tableId,
    name: delivery && !(h.customerName ?? '').trim(),
    phone: delivery && !isSaudiMobile(toLatinDigits((h.customerPhone ?? '').trim())),
  };
}

export const hasIssues = (i: HeaderIssues) => i.table || i.name || i.phone;
