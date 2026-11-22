import { describe, expect, it } from 'vitest';
import { isCategorySellable, isItemSellable } from './availability';

const cat = (isActive: boolean, a?: boolean) => ({ isActive, availableInBranch: a });
describe('availability', () => {
  it.each([
    [true, undefined, true],
    [true, true, true],
    [true, false, false],
    [false, undefined, false],
    [false, true, false],
  ])('category active=%s avail=%s -> %s', (act, av, out) => {
    expect(isCategorySellable(cat(act, av))).toBe(out);
  });
  it.each([
    [true, undefined, true, undefined, true],
    [true, true, true, true, true],
    [true, false, true, undefined, false],
    [false, undefined, true, undefined, false],
    [true, undefined, true, false, false],
    [true, undefined, false, undefined, false],
  ])('item(%s,%s) cat(%s,%s) -> %s', (ia, iv, ca, cv, out) => {
    expect(isItemSellable(cat(ia, iv), cat(ca, cv))).toBe(out);
  });
  it('missing category -> false', () => {
    expect(isItemSellable(cat(true), undefined)).toBe(false);
  });
});
