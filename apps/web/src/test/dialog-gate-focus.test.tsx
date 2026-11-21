import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { Dialog } from '../components/ui/Dialog';
import { GateBlockedContext } from '../app/device-gate/blocked-context';

function Harness({ open, blocked }: { open: boolean; blocked: boolean }) {
  return (
    <I18nextProvider i18n={i18n}>
      <button type="button">opener</button>
      <GateBlockedContext.Provider value={blocked}>
        <Dialog open={open} onClose={() => {}} title="T">
          <input aria-label="field" />
        </Dialog>
      </GateBlockedContext.Provider>
    </I18nextProvider>
  );
}

describe('Dialog focus across the device gate', () => {
  it('returns focus to the opener after open, block, unblock, close', () => {
    const { rerender } = render(<Harness open={false} blocked={false} />);
    const opener = screen.getByText('opener');
    opener.focus();
    rerender(<Harness open blocked={false} />);
    expect(document.activeElement).not.toBe(opener);
    rerender(<Harness open blocked />);
    // jsdom ignores `inert`; a browser drops focus to body when the portal root goes inert.
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).not.toBe(opener);
    rerender(<Harness open blocked={false} />);
    rerender(<Harness open={false} blocked={false} />);
    expect(document.activeElement).toBe(opener);
  });
});
