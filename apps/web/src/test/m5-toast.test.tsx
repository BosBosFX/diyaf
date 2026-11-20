import { act, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { Toaster } from '../components/ui/Toaster';
import { toast, useToastStore } from '../stores/toast-store';

const view = () =>
  render(
    <I18nextProvider i18n={i18n}>
      <Toaster />
    </I18nextProvider>,
  );

describe('toasts follow the current language (decision #120)', () => {
  beforeEach(async () => {
    useToastStore.setState({ items: [] });
    await act(() => i18n.changeLanguage('ar'));
  });
  afterEach(async () => {
    await act(() => i18n.changeLanguage('ar'));
  });

  it('re-renders a key toast when the language is switched', async () => {
    view();
    act(() => toast.success({ key: 'pos.held' }));
    expect(screen.getByText(i18n.t('pos.held', { lng: 'ar' }))).toBeInTheDocument();
    await act(() => i18n.changeLanguage('en'));
    expect(screen.getByText(i18n.t('pos.held', { lng: 'en' }))).toBeInTheDocument();
    expect(screen.queryByText(i18n.t('pos.held', { lng: 'ar' }))).toBeNull();
  });

  it('renders params and function messages with the current language', async () => {
    view();
    act(() => {
      toast.success({ key: 'pos.sync.retried', params: { count: 3 } });
      toast.error((t) => t('common.close'));
    });
    await act(() => i18n.changeLanguage('en'));
    expect(
      screen.getByText(i18n.t('pos.sync.retried', { count: 3, lng: 'en' })),
    ).toBeInTheDocument();
    expect(screen.getAllByText(i18n.t('common.close', { lng: 'en' })).length).toBeGreaterThan(0);
  });

  it('shows an identical message once', () => {
    view();
    act(() => {
      toast.success({ key: 'pos.sentToKitchen' });
      toast.success({ key: 'pos.sentToKitchen' });
    });
    expect(screen.getAllByText(i18n.t('pos.sentToKitchen'))).toHaveLength(1);
  });
});
