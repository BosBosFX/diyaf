import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import i18n from '../i18n';
import { LangToggle } from '../components/LangToggle';
import { SettingsPage } from '../features/admin/SettingsPage';
import { errorMessage } from '../lib/errors';
import { ApiError } from '../lib/api-client';
import type { SettingsDto } from '../lib/types';
import { apiError, mockApi, renderAdmin } from './admin-helpers';

const settings: SettingsDto = {
  tenant: {
    id: 't1',
    nameAr: 'ضياف',
    nameEn: 'Diyaf',
    vatNumber: '300000000000003',
    crNumber: '1010101010',
    logoUrl: null,
    receiptFooterAr: null,
    receiptFooterEn: null,
    timezone: 'Asia/Riyadh',
    currency: 'SAR',
    discountApprovalBp: 1000,
    version: 3,
  },
  branch: {
    id: 'b1',
    code: 'B01',
    nameAr: 'الفرع الرئيسي',
    nameEn: 'Main branch',
    street: null,
    buildingNo: null,
    district: null,
    city: null,
    postalCode: null,
    additionalNo: null,
    phone: null,
    isActive: true,
    version: 2,
  },
};

const getSettings = (c: { method: string; path: string }) =>
  c.method === 'GET' && c.path.startsWith('/settings') ? { json: settings } : undefined;

describe('Settings page', () => {
  beforeEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await act(() => i18n.changeLanguage('ar'));
  });

  it('validates the VAT number live', async () => {
    mockApi([getSettings]);
    renderAdmin(<SettingsPage />);
    const vat = await screen.findByLabelText(i18n.t('settings.vatNumber'));
    expect(screen.queryByText(i18n.t('validation.vat'))).toBeNull();

    fireEvent.change(vat, { target: { value: '123' } });
    expect(screen.getByText(i18n.t('validation.vat'))).toBeInTheDocument();

    fireEvent.change(vat, { target: { value: '400000000000003' } }); // must start with 3
    expect(screen.getByText(i18n.t('validation.vat'))).toBeInTheDocument();

    fireEvent.change(vat, { target: { value: '300000000000003' } });
    expect(screen.queryByText(i18n.t('validation.vat'))).toBeNull();
  });

  it('validates the CR number (10 digits)', async () => {
    mockApi([getSettings]);
    renderAdmin(<SettingsPage />);
    const cr = await screen.findByLabelText(new RegExp(i18n.t('settings.crNumber')));
    fireEvent.change(cr, { target: { value: '12345' } });
    expect(screen.getByText(i18n.t('validation.cr'))).toBeInTheDocument();
    fireEvent.change(cr, { target: { value: '1234567890' } });
    expect(screen.queryByText(i18n.t('validation.cr'))).toBeNull();
  });

  it('sends only the tenant section with its version (the branch section moved to Branches)', async () => {
    const calls = mockApi([
      (c) => (c.method === 'PATCH' ? { json: settings } : undefined),
      getSettings,
    ]);
    renderAdmin(<SettingsPage />);
    const nameEn = await screen.findByLabelText(i18n.t('fields.nameEn'));
    fireEvent.change(nameEn, { target: { value: 'Diyaf Co' } });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));
    await waitFor(() => expect(calls.some((c) => c.method === 'PATCH')).toBe(true));
    const patch = calls.find((c) => c.method === 'PATCH')!;
    expect(patch.body).toMatchObject({ tenant: { version: 3, nameEn: 'Diyaf Co' } });
    expect((patch.body as Record<string, unknown>).branch).toBeUndefined();
    expect(screen.queryByLabelText(i18n.t('settings.city'))).toBeNull();
  });

  it('shows the translated two-section conflict message with a reload action', async () => {
    mockApi([
      (c) =>
        c.method === 'PATCH'
          ? apiError(409, 'VERSION_CONFLICT', { currentVersion: 9, section: 'tenant' })
          : undefined,
      getSettings,
    ]);
    renderAdmin(<SettingsPage />);
    fireEvent.change(await screen.findByLabelText(i18n.t('fields.nameEn')), {
      target: { value: 'Diyaf Co' },
    });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.save') }));
    const msg = i18n.t('adminErrors.versionConflictSection', {
      section: i18n.t('adminErrors.section.tenant'),
    });
    expect(await screen.findByText(msg)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: i18n.t('common.reload') })).toBeInTheDocument();
  });

  it('switches between Arabic RTL and English LTR', async () => {
    mockApi([getSettings]);
    renderAdmin(
      <>
        <LangToggle />
        <SettingsPage />
      </>,
    );
    expect(await screen.findByRole('heading', { name: 'إعدادات المنشأة' })).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.languageLabel') }));
    expect(document.documentElement.dir).toBe('ltr');
    expect(await screen.findByRole('heading', { name: 'Business settings' })).toBeInTheDocument();
    expect(screen.getByLabelText('VAT number')).toBeInTheDocument();
  });
});

describe('errorMessage', () => {
  afterEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
  });

  it('translates a generic version conflict in both languages', async () => {
    const err = new ApiError(409, 'VERSION_CONFLICT', 'x', 'r', { currentVersion: 4 });
    expect(errorMessage(i18n.t, err)).toBe(
      'تم تعديل هذا السجل من جهة أخرى. أعد التحميل ثم حاول مرة ثانية.',
    );
    await act(() => i18n.changeLanguage('en'));
    expect(errorMessage(i18n.t, err)).toBe('Someone changed this record. Reload and try again.');
  });

  it('explains a blocked delete with the dependants', async () => {
    const err = new ApiError(409, 'CONFLICT', 'x', 'r', {
      reason: 'has_dependants',
      dependants: { items: 3 },
    });
    await act(() => i18n.changeLanguage('en'));
    expect(errorMessage(i18n.t, err)).toBe('Cannot delete: still used by 3 item(s)');
  });

  it('maps last_owner and forbidden reasons', () => {
    expect(
      errorMessage(i18n.t, new ApiError(409, 'CONFLICT', 'x', 'r', { reason: 'last_owner' })),
    ).toBe(i18n.t('adminErrors.lastOwner'));
    expect(
      errorMessage(i18n.t, new ApiError(403, 'FORBIDDEN', 'x', 'r', { reason: 'self_change' })),
    ).toBe(i18n.t('adminErrors.forbidden.self_change'));
  });
});
