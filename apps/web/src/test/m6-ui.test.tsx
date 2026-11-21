import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import type { ReactElement } from 'react';
import i18n from '../i18n';
import { Amount } from '../components/ui/Amount';
import { CurrencySign } from '../components/ui/CurrencySign';
import { DateTime } from '../components/ui/DateTime';
import { Button } from '../components/ui/Button';
import { NumPad } from '../components/ui/NumPad';
import { Td, Th } from '../components/ui/Table';
import { Toaster } from '../components/ui/Toaster';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { EmptyState } from '../components/ui/EmptyState';
import { Tabs } from '../components/ui/PageHeader';
import { DateRangeFilter, presetRange } from '../components/ui/DateRangeFilter';
import { LangToggle } from '../components/LangToggle';
import { setMoneyDisplayForTests } from '../lib/money-display';
import { useToastStore } from '../stores/toast-store';

const approvers = vi.hoisted(() => ({ list: [] as unknown[] }));
vi.mock('../features/pos/data', () => ({ useApprovers: () => approvers.list }));
vi.mock('../db/repos', () => ({ salesRepo: { verifyApproverPin: vi.fn() } }));

import { ManagerPinDialog } from '../features/pos/ManagerPinDialog';

const mgr = (id: string, nameAr: string) => ({ id, nameAr, nameEn: nameAr, role: 'manager' });

const wrap = (ui: ReactElement) => <I18nextProvider i18n={i18n}>{ui}</I18nextProvider>;
const T = (k: string) => i18n.t(k);

beforeEach(async () => {
  await act(() => i18n.changeLanguage('ar'));
  setMoneyDisplayForTests('text');
});
afterEach(async () => {
  setMoneyDisplayForTests('text');
  await act(() => i18n.changeLanguage('ar'));
});

describe('Amount', () => {
  it('text mode, Arabic: RTL isolate around an LTR number, number first', () => {
    const { container } = render(wrap(<Amount halalas={125000} />));
    const outer = container.querySelector('bdi')!;
    expect(outer).toHaveAttribute('dir', 'rtl');
    expect(outer).toHaveTextContent('1,250.00 ر.س');
    expect(outer.querySelector('bdi')).toHaveAttribute('dir', 'ltr');
  });

  it('text mode, English: one LTR isolate "1,250.00 SAR"', async () => {
    await act(() => i18n.changeLanguage('en'));
    const { container } = render(wrap(<Amount halalas={125000} />));
    const outer = container.querySelector('bdi')!;
    expect(outer).toHaveAttribute('dir', 'ltr');
    expect(outer).toHaveTextContent('1,250.00 SAR');
  });

  it.each(['ar', 'en'] as const)(
    'sign mode (%s): sign left of the number, real text, spoken label',
    async (lang) => {
      setMoneyDisplayForTests('sign');
      await act(() => i18n.changeLanguage(lang));
      const { container } = render(wrap(<Amount halalas={125000} />));
      const bdi = container.querySelector('bdi')!;
      expect(bdi).toHaveAttribute('dir', 'ltr');
      expect(bdi.textContent).toBe('⃁ 1,250.00');
      const img = screen.getByRole('img');
      expect(img).toHaveTextContent('⃁');
      expect(img).toHaveAttribute('aria-label', lang === 'ar' ? 'ريال سعودي' : 'Saudi riyal');
      expect(img).toHaveClass('riyal-sign');
    },
  );

  it('currency={false} renders only the number; negatives keep the minus inside the isolate', () => {
    const { container } = render(wrap(<Amount halalas={-2960} currency={false} />));
    const bdi = container.querySelector('bdi')!;
    expect(bdi).toHaveAttribute('dir', 'ltr');
    expect(bdi.textContent).toBe('-29.60');
  });

  it('lang prop overrides the UI language', () => {
    const { container } = render(wrap(<Amount halalas={2500} lang="en" />));
    expect(container).toHaveTextContent('25.00 SAR');
  });
});

describe('CurrencySign', () => {
  it('shows the text label in fallback and the sign otherwise', () => {
    const { container, rerender } = render(wrap(<CurrencySign lang="en" />));
    expect(container).toHaveTextContent('SAR');
    setMoneyDisplayForTests('sign');
    rerender(wrap(<CurrencySign lang="en" />));
    expect(container.textContent).toBe('⃁');
  });
});

describe('DateTime', () => {
  const iso = '2026-11-20T12:04:59Z'; // 3:04 pm Riyadh

  it('Arabic: date and time in LTR isolates, ص/م after them, no seconds', () => {
    const { container } = render(wrap(<DateTime iso={iso} />));
    expect(container.textContent).toBe('2026-11-20 · 3:04 م');
    expect(container.querySelectorAll('bdi[dir="ltr"]')).toHaveLength(2);
  });

  it('English: one LTR isolate "20 Nov 2026, 3:04 PM"', async () => {
    await act(() => i18n.changeLanguage('en'));
    const { container } = render(wrap(<DateTime iso={iso} />));
    expect(container.textContent).toBe('20 Nov 2026, 3:04 PM');
    expect(container.querySelector('bdi')).toHaveAttribute('dir', 'ltr');
  });

  it('kinds and business dates', async () => {
    const { container, rerender } = render(wrap(<DateTime iso={iso} kind="time" />));
    expect(container.textContent).toBe('3:04 م');
    rerender(wrap(<DateTime iso={iso} kind="date" />));
    expect(container.textContent).toBe('2026-11-20');
    await act(() => i18n.changeLanguage('en'));
    rerender(wrap(<DateTime date="2026-11-01" kind="date" />));
    expect(container.textContent).toBe('1 Nov 2026');
  });

  it('renders nothing for an invalid instant', () => {
    const { container } = render(wrap(<DateTime iso="bad" />));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Button', () => {
  it.each([
    ['primary', 'bg-primary'],
    ['secondary', 'bg-sand-soft'],
    ['outline', 'border-line'],
    ['ghost', 'bg-transparent'],
    ['danger', 'bg-danger'],
    ['danger-outline', 'border-danger/40'],
    ['danger-ghost', 'text-danger'],
  ] as const)('variant %s', (variant, cls) => {
    render(<Button variant={variant}>x</Button>);
    const b = screen.getByRole('button');
    expect(b).toHaveClass(cls);
    expect(b).toHaveClass('min-h-12');
  });

  it('sizes lg and xl are at least 56 and 64 px', () => {
    render(
      <>
        <Button size="lg">a</Button>
        <Button size="xl">b</Button>
      </>,
    );
    expect(screen.getByText('a')).toHaveClass('min-h-14');
    expect(screen.getByText('b')).toHaveClass('min-h-16');
  });
});

describe('NumPad', () => {
  it('keys are white bordered 64 px targets and the backspace is labelled "Delete digit"', () => {
    const onChange = vi.fn();
    render(wrap(<NumPad value="12" onChange={onChange} />));
    const five = screen.getByRole('button', { name: '5' });
    expect(five).toHaveClass('bg-white', 'border', 'min-h-16');
    fireEvent.click(screen.getByRole('button', { name: T('ui.deleteDigit') }));
    expect(onChange).toHaveBeenCalledWith('1');
  });
});

describe('Table alignment', () => {
  it('emits exactly one alignment class', () => {
    render(
      <table>
        <thead>
          <tr>
            <Th align="end">h</Th>
            <Th>s</Th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <Td align="end">1</Td>
          </tr>
        </tbody>
      </table>,
    );
    const end = screen.getByText('h');
    expect(end).toHaveClass('text-end');
    expect(end).not.toHaveClass('text-start');
    expect(screen.getByText('s')).toHaveClass('text-start');
    expect(screen.getByText('1')).toHaveClass('text-end', 'tabular-nums', 'whitespace-nowrap');
    expect(screen.getByText('1')).not.toHaveClass('text-start');
  });
});

describe('Toaster', () => {
  afterEach(() => useToastStore.setState({ items: [] }));

  it('close button is 48 px, shows at most 3 toasts, offset moves it above a sticky bar', () => {
    useToastStore.setState({
      items: [1, 2, 3, 4].map((id) => ({
        id,
        kind: 'success' as const,
        message: () => `m${id}`,
        sig: null,
      })),
    });
    const { container, rerender } = render(wrap(<Toaster />));
    expect(screen.queryByText('m1')).toBeNull();
    expect(screen.getByText('m4')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: T('common.close') })[0]).toHaveClass('size-12');
    expect((container.firstElementChild as HTMLElement).style.bottom).toContain('+ 1rem');
    rerender(wrap(<Toaster offset="above-bar" />));
    expect((container.firstElementChild as HTMLElement).style.bottom).toContain('+ 6rem');
  });
});

describe('ConfirmDialog', () => {
  it('Cancel is outline, confirm is the danger button, busy disables both', () => {
    const { rerender } = render(
      wrap(
        <ConfirmDialog
          open
          title="t"
          body="b"
          confirmLabel="Remove it"
          cancelLabel="Keep it"
          onConfirm={() => {}}
          onClose={() => {}}
        />,
      ),
    );
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveClass('border-line');
    expect(screen.getByRole('button', { name: 'Remove it' })).toHaveClass('bg-danger');
    rerender(
      wrap(<ConfirmDialog open busy title="t" body="b" onConfirm={() => {}} onClose={() => {}} />),
    );
    expect(screen.getByRole('button', { name: T('common.saving') })).toBeDisabled();
  });

  it('Escape closes unless busy', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      wrap(<ConfirmDialog open title="t" body="b" onConfirm={() => {}} onClose={onClose} />),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    rerender(
      wrap(<ConfirmDialog open busy title="t" body="b" onConfirm={() => {}} onClose={onClose} />),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('EmptyState, Tabs, LangToggle', () => {
  it('compact empty state has no dashed card', () => {
    const { container } = render(<EmptyState size="compact" title="Nothing" />);
    expect(container.firstElementChild).not.toHaveClass('border-dashed');
    expect(container.querySelector('svg')).toHaveAttribute('width', '32');
  });

  it('tabs show a count badge and never wrap', () => {
    render(
      <Tabs
        value="a"
        onChange={() => {}}
        label="l"
        tabs={[
          { id: 'a', label: 'Active', count: 3 },
          { id: 'b', label: 'Paid' },
        ]}
      />,
    );
    const tab = screen.getByRole('tab', { name: /Active/ });
    expect(tab).toHaveClass('whitespace-nowrap', 'min-h-12');
    expect(tab).toHaveTextContent('3');
  });

  it('LangToggle onPrimary is outlined, not a white pill', () => {
    render(wrap(<LangToggle tone="onPrimary" />));
    const b = screen.getByRole('button');
    expect(b).toHaveClass('bg-transparent', 'text-white');
    expect(b).not.toHaveClass('bg-white');
  });
});

describe('DateRangeFilter', () => {
  it('presets are Riyadh business-date arithmetic', () => {
    expect(presetRange('yesterday', '2026-03-01')).toEqual({
      from: '2026-02-28',
      to: '2026-02-28',
    });
    expect(presetRange('last7', '2026-11-20')).toEqual({ from: '2026-11-14', to: '2026-11-20' });
    expect(presetRange('thisMonth', '2026-11-20')).toEqual({
      from: '2026-11-01',
      to: '2026-11-20',
    });
    expect(presetRange('lastMonth', '2026-01-15')).toEqual({
      from: '2025-12-01',
      to: '2025-12-31',
    });
    expect(presetRange('custom', '2026-11-20')).toBeNull();
  });

  it('selects a preset, shows the summary, and reveals the date inputs for custom', () => {
    const onChange = vi.fn();
    render(
      wrap(
        <DateRangeFilter
          from="2026-11-01"
          to="2026-11-20"
          today="2026-11-20"
          onChange={onChange}
        />,
      ),
    );
    expect(screen.getByRole('button', { name: T('ui.range.thisMonth') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(screen.getByRole('button', { name: T('ui.range.yesterday') }));
    expect(onChange).toHaveBeenCalledWith({ from: '2026-11-19', to: '2026-11-19' });
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: T('ui.range.custom') }));
    expect(document.querySelectorAll('input[type="date"]')).toHaveLength(2);
  });
});

describe('ManagerPinDialog', () => {
  it('shows the context and skips the pick step with a single approver', () => {
    approvers.list = [mgr('m1', 'سارة')];
    render(
      wrap(<ManagerPinDialog open context="خصم 20%" onApproved={() => {}} onClose={() => {}} />),
    );
    expect(screen.getByTestId('approval-context')).toHaveTextContent('خصم 20%');
    expect(screen.getByText(T('pos.approval.enterPin'))).toBeInTheDocument();
    expect(screen.queryByText(T('pos.approval.pick'))).toBeNull();
    expect(screen.queryByText(T('pos.approval.changeApprover'))).toBeNull();
  });

  it('asks who approves when there are several', () => {
    approvers.list = [mgr('m1', 'سارة'), mgr('m2', 'خالد')];
    render(wrap(<ManagerPinDialog open onApproved={() => {}} onClose={() => {}} />));
    expect(screen.getByText(T('pos.approval.pick'))).toBeInTheDocument();
    fireEvent.click(screen.getByText('خالد'));
    expect(screen.getByText(T('pos.approval.changeApprover'))).toBeInTheDocument();
  });
});
