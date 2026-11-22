import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router';
import type { ReportsMeta } from '@diyaf/shared';
import i18n from '../i18n';
import { BranchSwitcher } from '../components/layout/BranchSwitcher';
import { UnsavedGuardHost, useUnsavedGuard } from '../components/form/unsaved-guard';
import { ExpenseForm } from '../features/expenses/ExpenseForm';
import { ItemForm } from '../features/admin/ItemForm';
import { readStoredScope, useBranchScopeStore } from '../lib/branch-scope';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { mockApi } from './admin-helpers';

const B1 = '0198a000-0000-7000-8000-000000000001';
const B2 = '0198a000-0000-7000-8000-000000000002';
const CAT = '0198a000-0000-7000-8000-0000000000c1';
const ME: Me = {
  id: 'u-owner',
  tenantId: 't1',
  branchId: null,
  role: 'owner',
  nameAr: 'م',
  nameEn: 'O',
  email: null,
  deviceId: null,
  amr: 'pwd',
  tenant: { id: 't1', nameAr: 'ض', nameEn: 'D' },
};
const branch = (id: string, code: string) => ({
  id,
  code,
  nameAr: `فرع ${code}`,
  nameEn: `Branch ${code}`,
  street: null,
  buildingNo: null,
  district: null,
  city: null,
  postalCode: null,
  additionalNo: null,
  phone: null,
  isActive: true,
  version: 1,
});

function shell(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={i18n}>
        <MemoryRouter>
          {ui}
          <UnsavedGuardHost />
        </MemoryRouter>
      </I18nextProvider>
    </QueryClientProvider>,
  );
}

beforeEach(async () => {
  localStorage.clear();
  useBranchScopeStore.setState({ stored: null });
  useAuthStore.setState({ user: ME, ready: true });
  await act(() => i18n.changeLanguage('en'));
});
afterEach(() => {
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe('ItemForm sheet guard', () => {
  const renderItem = (onClose: () => void) => {
    mockApi([]);
    return shell(
      <ItemForm
        categories={[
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
        ]}
        stations={[]}
        groups={[]}
        onClose={onClose}
      />,
    );
  };

  it('asks on Escape when dirty, but the Cancel button closes without asking', async () => {
    const onClose = vi.fn();
    renderItem(onClose);
    fireEvent.change(document.querySelector('#i-nameEn') as HTMLInputElement, {
      target: { value: 'Tea' },
    });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(await screen.findByTestId('unsaved-dialog')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    // Stay keeps the sheet open.
    fireEvent.click(screen.getByRole('button', { name: i18n.t('form.stay') }));
    await waitFor(() => expect(screen.queryByTestId('unsaved-dialog')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    // Explicit Cancel is a discard: no prompt.
    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.cancel') }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('unsaved-dialog')).toBeNull();
  });

  it('closes on Escape without a prompt while clean', () => {
    const onClose = vi.fn();
    renderItem(onClose);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ExpenseForm', () => {
  it('accepts an Arabic-Indic amount and a spaced supplier VAT number', () => {
    mockApi([]);
    shell(<ExpenseForm open meta={{ today: '2026-09-15' } as ReportsMeta} onClose={() => {}} />);
    const total = document.querySelector('#exp-total') as HTMLInputElement;
    fireEvent.change(total, { target: { value: '١٢٣٫٥٠' } });
    expect(total.value).toBe('123.50');
    expect(screen.getByTestId('vat-preview')).toHaveTextContent('16.11');

    const vat = document.querySelector('#exp-supplier-vat') as HTMLInputElement;
    fireEvent.change(vat, { target: { value: '٣٠٠ ٠٠٠ ٠٠٠ ٠٠٠ ٠٠٣' } });
    expect(vat.value).toBe('300000000000003');
  });
});

describe('BranchSwitcher with an unsaved form', () => {
  function Dirty({ dirty }: { dirty: boolean }) {
    useUnsavedGuard(dirty);
    return null;
  }
  const setup = (dirty: boolean) => {
    mockApi([
      (c) =>
        c.method === 'GET' && c.path.startsWith('/branches')
          ? { json: { items: [branch(B1, 'B01'), branch(B2, 'B02')] } }
          : undefined,
    ]);
    shell(
      <>
        <Dirty dirty={dirty} />
        <BranchSwitcher />
      </>,
    );
  };

  const pick = async (name: string) => {
    fireEvent.click(await screen.findByTestId('branch-switcher'));
    fireEvent.click(
      within(screen.getByRole('listbox')).getByRole('option', { name: new RegExp(name) }),
    );
  };

  it('asks first; Stay keeps the scope, Leave switches', async () => {
    setup(true);
    await pick('B02');
    expect(await screen.findByTestId('unsaved-dialog')).toBeInTheDocument();
    expect(readStoredScope(ME.id)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: i18n.t('form.stay') }));
    await waitFor(() => expect(screen.queryByTestId('unsaved-dialog')).toBeNull());
    expect(readStoredScope(ME.id)).toBeNull();
    expect(screen.getByTestId('branch-switcher')).toHaveTextContent(i18n.t('branchScope.all'));

    await pick('B02');
    fireEvent.click(await screen.findByRole('button', { name: i18n.t('form.leave') }));
    await waitFor(() => expect(readStoredScope(ME.id)?.scope).toBe(B2));
  });

  it('switches at once when nothing is dirty', async () => {
    setup(false);
    await pick('B02');
    await waitFor(() => expect(readStoredScope(ME.id)?.scope).toBe(B2));
    expect(screen.queryByTestId('unsaved-dialog')).toBeNull();
  });
});
