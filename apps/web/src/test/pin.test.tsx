import { render, screen, fireEvent, act } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n';
import { PinPad } from '../features/auth/PinPad';
import { ApiError } from '../lib/api-client';

const bad = () => Promise.reject(new ApiError(401, 'INVALID_CREDENTIALS', 'x'));

function setup(onSubmit: (pin: string) => Promise<void>) {
  return render(
    <I18nextProvider i18n={i18n}>
      <PinPad onSubmit={onSubmit} />
    </I18nextProvider>,
  );
}

async function enter(pin: string) {
  for (const d of pin) fireEvent.click(screen.getByRole('button', { name: d }));
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: i18n.t('pin.ok') }));
  });
}

describe('PinPad', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('submits the entered digits', async () => {
    const submit = vi.fn(() => Promise.resolve());
    setup(submit);
    await enter('1234');
    expect(submit).toHaveBeenCalledWith('1234');
  });

  it('does not count network errors as failed attempts', async () => {
    const submit = vi.fn(() => Promise.reject(new ApiError(0, 'NETWORK', 'x')));
    setup(submit);
    for (let i = 0; i < 6; i++) await enter('1234');
    expect(submit).toHaveBeenCalledTimes(6);
    expect(screen.getByRole('button', { name: '1' })).toBeEnabled();
    expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('errors.NETWORK'));
  });

  it('persists the lock per device across remounts', async () => {
    const view = setup(vi.fn(bad));
    for (let i = 0; i < 5; i++) await enter('1234');
    view.unmount();
    setup(vi.fn(bad));
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();
  });

  it('locks for 30 s after 5 failures then unlocks', async () => {
    const submit = vi.fn(bad);
    setup(submit);
    for (let i = 0; i < 5; i++) await enter('1234');
    expect(submit).toHaveBeenCalledTimes(5);
    expect(screen.getByRole('alert')).toHaveTextContent('30');
    expect(screen.getByRole('button', { name: '1' })).toBeDisabled();
    for (let i = 0; i < 30; i++) await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByRole('button', { name: '1' })).toBeEnabled();
  });
});
