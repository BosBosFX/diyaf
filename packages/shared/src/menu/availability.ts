import type { PullCategoryDto, PullItemDto } from '../schemas/branches';

/*
 * M13 per-branch menu availability on the POS (ARCHITECTURE §19.2, decision #147). Pure.
 * Owner: frontend-dev (M13.3), with tests in availability.test.ts. Availability is a display filter
 * only (what the cashier can add); it never changes prices, totals, push validation or receipts.
 */

/**
 * true iff the category may be shown on the POS of this device's branch:
 * `isActive && availableInBranch !== false` (undefined = available, rows pulled before M13).
 */
export function isCategorySellable(
  category: Pick<PullCategoryDto, 'isActive' | 'availableInBranch'>,
): boolean {
  return category.isActive && category.availableInBranch !== false;
}

/**
 * true iff the item may be added on the POS of this device's branch:
 * `item.isActive && item.availableInBranch !== false` AND its category is sellable
 * (`category` undefined, i.e. not in Dexie → false).
 */
export function isItemSellable(
  item: Pick<PullItemDto, 'isActive' | 'availableInBranch'>,
  category: Pick<PullCategoryDto, 'isActive' | 'availableInBranch'> | undefined,
): boolean {
  return (
    item.isActive && item.availableInBranch !== false && !!category && isCategorySellable(category)
  );
}
