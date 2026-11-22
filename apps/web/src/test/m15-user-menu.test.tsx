import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { UserMenu } from '../components/layout/UserMenu';
import { useAuthStore } from '../stores/auth-store';
import type { Me } from '../lib/types';
import { mockBreakpoint } from './utils/viewport';

let restore: (() => void) | null = null;

beforeEach(async () => {
  restore = mockBreakpoint('desktop');
  await act(() => i18n.changeLanguage('en'));
  useAuthStore.setState({
    user: {
      id: '0190a000-0000-7000-8000-000000000001',
      tenantId: '0190a000-0000-7000-8000-000000000002',
      branchId: null,
      role: 'owner',
      nameAr: 'المالك',
      nameEn: 'Sara Owner',
      email: 'o@x.sa',
      deviceId: null,
      amr: 'pwd',
      tenant: { id: '0190a000-0000-7000-8000-000000000002', nameAr: 'مطعم', nameEn: 'Diner' },
    } as Me,
    ready: true,
  });
});
afterEach(() => restore?.());

const open = () => {
  render(
    <I18nextProvider i18n={i18n}>
      <UserMenu />
      <button data-testid="outside">x</button>
    </I18nextProvider>,
  );
  const trigger = screen.getByTestId('user-menu-trigger');
  fireEvent.click(trigger);
  expect(screen.getByTestId('user-menu')).toBeInTheDocument();
  return trigger;
};

describe('UserMenu popover', () => {
  it('Escape on the trigger closes and keeps focus on it', () => {
    const trigger = open();
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByTestId('user-menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('Escape inside the panel closes and returns focus to the trigger', () => {
    const trigger = open();
    const item = screen.getAllByRole('menuitem')[0]!;
    item.focus();
    fireEvent.keyDown(item, { key: 'Escape' });
    expect(screen.queryByTestId('user-menu')).toBeNull();
    expect(trigger).toHaveFocus();
  });

  it('Tab from the trigger and an outside pointerdown close it', () => {
    const trigger = open();
    fireEvent.keyDown(trigger, { key: 'Tab' });
    expect(screen.queryByTestId('user-menu')).toBeNull();
    fireEvent.click(trigger);
    expect(screen.getByTestId('user-menu')).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByTestId('outside'));
    expect(screen.queryByTestId('user-menu')).toBeNull();
  });
});
