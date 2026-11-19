import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import i18n from '../i18n';
import { ItemsPanel } from '../features/admin/ItemsPanel';
import type { ItemAdminDto } from '../lib/types';
import { apiError, mockApi, renderAdmin } from './admin-helpers';

const CAT = '0198a000-0000-7000-8000-000000000001';
const STATION = '0198a000-0000-7000-8000-000000000002';
const GROUP = '0198a000-0000-7000-8000-000000000003';
const NEW_ID = '0198a000-0000-7000-8000-000000000004';

const lookups = (c: { method: string; path: string }) => {
  if (c.method !== 'GET') return undefined;
  if (c.path.startsWith('/categories'))
    return {
      json: {
        items: [
          {
            id: CAT,
            nameAr: 'مشروبات',
            nameEn: 'Drinks',
            color: null,
            imageUrl: null,
            sortOrder: 0,
            isActive: true,
            version: 1,
          },
        ],
      },
    };
  if (c.path.startsWith('/stations'))
    return {
      json: { items: [{ id: STATION, nameAr: 'بار', nameEn: 'Bar', sortOrder: 0, version: 1 }] },
    };
  if (c.path.startsWith('/modifier-groups'))
    return {
      json: {
        items: [
          {
            id: GROUP,
            nameAr: 'الحجم',
            nameEn: 'Size',
            selection: 'single',
            minSelect: 1,
            maxSelect: 1,
            sortOrder: 0,
            version: 1,
            modifiers: [],
            itemCount: 0,
          },
        ],
      },
    };
  return undefined;
};

const existing: ItemAdminDto = {
  id: NEW_ID,
  categoryId: CAT,
  nameAr: 'شاي',
  nameEn: 'Tea',
  descriptionAr: null,
  descriptionEn: null,
  price: 1000,
  vatRateBp: 1500,
  imageUrl: null,
  stationId: null,
  sku: null,
  sortOrder: 0,
  isActive: true,
  version: 4,
  modifierGroups: [],
};

describe('Item form', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('posts the item with the price in halalas, then links the modifier groups', async () => {
    const calls = mockApi([
      (c) =>
        c.method === 'POST' && c.path === '/items'
          ? { status: 201, json: { ...existing, nameAr: 'قهوة', nameEn: 'Coffee', price: 3550 } }
          : undefined,
      (c) =>
        c.method === 'PUT' && c.path === `/items/${NEW_ID}/modifier-groups`
          ? { json: { ...existing, modifierGroups: [{ groupId: GROUP, sortOrder: 0 }] } }
          : undefined,
      (c) =>
        c.method === 'GET' && c.path.startsWith('/items') ? { json: { items: [] } } : undefined,
      lookups,
    ]);
    renderAdmin(<ItemsPanel />);

    fireEvent.click(await screen.findByRole('button', { name: i18n.t('items.new') }));
    fireEvent.change(await screen.findByLabelText(i18n.t('fields.nameAr')), {
      target: { value: 'قهوة' },
    });
    fireEvent.change(screen.getByLabelText(i18n.t('fields.nameEn')), {
      target: { value: 'Coffee' },
    });
    fireEvent.change(screen.getByLabelText(i18n.t('items.price')), { target: { value: '35.5' } });
    fireEvent.change(screen.getByLabelText(i18n.t('items.station')), {
      target: { value: STATION },
    });
    fireEvent.click(
      screen.getByRole('button', { name: i18n.t('items.addGroup', { name: 'الحجم' }) }),
    );
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));

    await waitFor(() => expect(calls.some((c) => c.method === 'PUT')).toBe(true));
    const post = calls.find((c) => c.method === 'POST')!;
    expect(post.path).toBe('/items');
    expect(post.body).toEqual({
      categoryId: CAT,
      nameAr: 'قهوة',
      nameEn: 'Coffee',
      price: 3550,
      stationId: STATION,
      isActive: true,
    });
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.body).toEqual({ groups: [{ groupId: GROUP, sortOrder: 0 }] });
  });

  it('does not call the API for an invalid price and shows the message', async () => {
    const calls = mockApi([
      (c) =>
        c.method === 'GET' && c.path.startsWith('/items') ? { json: { items: [] } } : undefined,
      lookups,
    ]);
    renderAdmin(<ItemsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('items.new') }));
    fireEvent.change(await screen.findByLabelText(i18n.t('fields.nameAr')), {
      target: { value: 'قهوة' },
    });
    fireEvent.change(screen.getByLabelText(i18n.t('fields.nameEn')), {
      target: { value: 'Coffee' },
    });
    fireEvent.change(screen.getByLabelText(i18n.t('items.price')), { target: { value: '1.234' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));
    expect(await screen.findAllByText(i18n.t('validation.money'))).not.toHaveLength(0);
    expect(calls.some((c) => c.method === 'POST')).toBe(false);
  });

  it('PATCHes with the version and shows the conflict message', async () => {
    const calls = mockApi([
      (c) =>
        c.method === 'PATCH' ? apiError(409, 'VERSION_CONFLICT', { currentVersion: 6 }) : undefined,
      (c) =>
        c.method === 'GET' && c.path.startsWith('/items')
          ? { json: { items: [existing] } }
          : undefined,
      lookups,
    ]);
    renderAdmin(<ItemsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: `${i18n.t('common.edit')}: شاي` }));
    fireEvent.change(await screen.findByLabelText(i18n.t('items.price')), {
      target: { value: '12' },
    });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));
    expect(await screen.findByText(i18n.t('adminErrors.versionConflict'))).toBeInTheDocument();
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.path).toBe(`/items/${NEW_ID}`);
    expect(patch.body).toMatchObject({ version: 4, price: 1200 });
  });
});
