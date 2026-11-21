import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { AppShell } from '../components/layout/AppShell';
import { Dialog } from '../components/ui/Dialog';
import { PageHeader } from '../components/ui/PageHeader';
import { mockBreakpoint } from './utils/viewport';

let restore: () => void = () => {};
beforeEach(async () => {
  await act(() => i18n.changeLanguage('ar'));
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  });
});
afterEach(() => {
  restore();
  vi.unstubAllGlobals();
});

function Page({ onNew = () => {} }: { onNew?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <I18nextProvider i18n={i18n}>
      <AppShell header={<span>h</span>}>
        <PageHeader
          title="T"
          primaryAction={{
            label: 'New thing',
            onClick: () => {
              onNew();
              setOpen(true);
            },
          }}
        />
        <Dialog open={open} onClose={() => setOpen(false)} title="D">
          body
        </Dialog>
      </AppShell>
    </I18nextProvider>
  );
}

describe('PageHeader primaryAction / Fab', () => {
  it('phone: FAB with accessible name, not in the header', () => {
    restore = mockBreakpoint('phone');
    render(<Page />);
    const fab = screen.getByTestId('fab');
    expect(screen.getByRole('button', { name: 'New thing' })).toBe(fab);
    expect(fab.closest('h1, [data-testid="app-header"]')).toBeNull();
    expect(screen.getByTestId('app-content').className).toContain('pb-24');
  });

  it('desktop: header button, no FAB', () => {
    restore = mockBreakpoint('desktop');
    render(<Page />);
    expect(screen.queryByTestId('fab')).toBeNull();
    expect(screen.getByRole('button', { name: 'New thing' })).toBeInTheDocument();
  });

  it('collapses on scroll down, keeps the name, expands on scroll up', () => {
    restore = mockBreakpoint('phone');
    render(<Page />);
    const content = screen.getByTestId('app-content');
    const fab = screen.getByTestId('fab');
    expect(fab.dataset.collapsed).toBe('false');
    content.scrollTop = 200;
    fireEvent.scroll(content);
    expect(fab.dataset.collapsed).toBe('true');
    expect(screen.getByRole('button', { name: 'New thing' })).toBe(fab);
    content.scrollTop = 150;
    fireEvent.scroll(content);
    expect(fab.dataset.collapsed).toBe('false');
  });

  it('hides while a dialog is open', () => {
    restore = mockBreakpoint('phone');
    render(<Page />);
    fireEvent.click(screen.getByTestId('fab'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('fab')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('fab')).toBeInTheDocument();
  });
});
