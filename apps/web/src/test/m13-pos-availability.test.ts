import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../db/dexie';
import { catalogRepo } from '../db/repos/catalog';

const base = { tenantId: 't', sortOrder: 0, createdAt: '', updatedAt: '' };
const cat = (id: string, extra: Record<string, unknown> = {}) =>
  ({ ...base, id, nameAr: id, nameEn: id, isActive: true, ...extra }) as never;
const item = (id: string, categoryId: string, extra: Record<string, unknown> = {}) =>
  ({ ...base, id, categoryId, nameAr: id, nameEn: id, isActive: true, ...extra }) as never;

beforeEach(async () => {
  await db.categories.clear();
  await db.items.clear();
  await db.categories.bulkPut([
    cat('c-ok'),
    cat('c-off', { availableInBranch: false }),
    cat('c-allgone'),
    cat('c-empty'),
  ]);
  await db.items.bulkPut([
    item('i-old', 'c-ok'), // availableInBranch undefined = available
    item('i-off', 'c-ok', { availableInBranch: false }),
    item('i-incat-off', 'c-off'),
    item('i-g1', 'c-allgone', { availableInBranch: false }),
  ]);
});

describe('M13 POS catalog availability', () => {
  it('hides unavailable items and treats undefined as available', async () => {
    expect((await catalogRepo.listItemsByCategory('c-ok')).map((i) => i.id)).toEqual(['i-old']);
    expect((await catalogRepo.listItems()).map((i) => i.id)).toEqual(['i-old']);
  });
  it('hides unavailable categories and categories whose items are all unavailable', async () => {
    expect((await catalogRepo.listCategories()).map((c) => c.id).sort()).toEqual([
      'c-empty',
      'c-ok',
    ]);
  });
  it('items of an unavailable category are hidden', async () => {
    expect(await catalogRepo.listItemsByCategory('c-off')).toEqual([]);
  });
  it('getItem still resolves an unavailable item (open orders keep loading)', async () => {
    expect((await catalogRepo.getItem('i-off'))?.id).toBe('i-off');
  });
});
