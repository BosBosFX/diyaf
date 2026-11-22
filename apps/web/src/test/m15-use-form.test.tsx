/* eslint-disable react-hooks/globals, react-hooks/refs -- test harness exposes the hook API */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useForm, type FieldErrors } from '../components/form/useForm';

type V = { name: string; vat: string; tags: string[] };
const initial: V = { name: 'Cafe', vat: '', tags: ['a'] };
const validate = (v: V): FieldErrors<V> => {
  const e: FieldErrors<V> = {};
  if (!v.name.trim()) e.name = 'name required';
  if (v.vat !== '' && !/^\d{3}$/.test(v.vat)) e.vat = 'vat invalid';
  return e;
};

let api!: ReturnType<typeof useForm<V>>;
let submitResult: boolean | undefined;
function Harness() {
  api = useForm({ initial, validate });
  return (
    <form ref={api.formRef}>
      <input
        data-testid="name"
        value={api.values.name}
        onChange={(e) => api.set('name', e.target.value)}
        onBlur={api.onBlur('name')}
        aria-invalid={api.error('name') ? true : undefined}
      />
      <input
        data-testid="vat"
        value={api.values.vat}
        onChange={(e) => api.set('vat', e.target.value)}
        onBlur={api.onBlur('vat')}
        aria-invalid={api.error('vat') ? true : undefined}
      />
      <output data-testid="vat-err">{api.error('vat') ?? ''}</output>
      <output data-testid="name-err">{api.error('name') ?? ''}</output>
      <button type="button" onClick={() => (submitResult = api.submit())}>
        go
      </button>
    </form>
  );
}

let frames: FrameRequestCallback[] = [];
const flushFrames = () => act(() => frames.splice(0).forEach((cb) => cb(0)));
beforeEach(() => {
  submitResult = undefined;
  frames = [];
  // Like a browser: callbacks run after React has committed the armed errors.
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb));
});
afterEach(() => vi.unstubAllGlobals());

const vat = () => screen.getByTestId('vat') as HTMLInputElement;

describe('useForm validation timing', () => {
  it('shows nothing while typing, shows on blur, clears live', () => {
    render(<Harness />);
    fireEvent.change(vat(), { target: { value: '12' } });
    expect(screen.getByTestId('vat-err').textContent).toBe('');
    fireEvent.blur(vat());
    expect(screen.getByTestId('vat-err').textContent).toBe('vat invalid');
    fireEvent.change(vat(), { target: { value: '123' } });
    expect(screen.getByTestId('vat-err').textContent).toBe('');
  });

  it('tabbing through an untouched invalid field shows no error', () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('name'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('name'), { target: { value: 'x' } });
    fireEvent.blur(vat());
    expect(screen.getByTestId('vat-err').textContent).toBe('');
  });

  it('submit arms every invalid field, returns false and focuses the first invalid one', () => {
    render(<Harness />);
    fireEvent.change(screen.getByTestId('name'), { target: { value: '' } });
    fireEvent.change(vat(), { target: { value: '1' } });
    fireEvent.click(screen.getByText('go'));
    expect(submitResult).toBe(false);
    flushFrames();
    expect(screen.getByTestId('name-err').textContent).toBe('name required');
    expect(screen.getByTestId('vat-err').textContent).toBe('vat invalid');
    expect(document.activeElement).toBe(screen.getByTestId('name'));
  });

  it('submit returns true when valid', () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('go'));
    expect(submitResult).toBe(true);
  });

  it('server errors show, and clear when that field changes', () => {
    render(<Harness />);
    act(() => api.setServerErrors({ vat: 'taken' }));
    expect(screen.getByTestId('vat-err').textContent).toBe('taken');
    fireEvent.change(vat(), { target: { value: '123' } });
    expect(screen.getByTestId('vat-err').textContent).toBe('');
  });
});

describe('useForm dirty / reset / commit', () => {
  it('tracks dirty against the baseline, arrays by value', () => {
    render(<Harness />);
    expect(api.dirty).toBe(false);
    act(() => api.set('tags', ['a']));
    expect(api.dirty).toBe(false);
    act(() => api.set('tags', ['a', 'b']));
    expect(api.dirty).toBe(true);
    act(() => api.set('tags', ['a']));
    expect(api.dirty).toBe(false);
  });

  it('reset returns to baseline and clears errors', () => {
    render(<Harness />);
    fireEvent.change(vat(), { target: { value: '1' } });
    fireEvent.blur(vat());
    expect(api.dirty).toBe(true);
    act(() => api.reset());
    expect(api.dirty).toBe(false);
    expect(vat().value).toBe('');
    expect(screen.getByTestId('vat-err').textContent).toBe('');
  });

  it('commit makes current values the new baseline; reset then keeps them', () => {
    render(<Harness />);
    fireEvent.change(vat(), { target: { value: '123' } });
    act(() => api.commit());
    expect(api.dirty).toBe(false);
    fireEvent.change(vat(), { target: { value: '999' } });
    expect(api.dirty).toBe(true);
    act(() => api.reset());
    expect(vat().value).toBe('123');
  });

  it('commit in an async handler uses the latest values, not a stale closure', async () => {
    render(<Harness />);
    const handler = async () => {
      await Promise.resolve();
      api.commit();
    };
    fireEvent.change(vat(), { target: { value: '321' } });
    await act(() => handler());
    expect(api.dirty).toBe(false);
  });

  it('edits typed while a save is in flight stay dirty after commit()', async () => {
    render(<Harness />);
    fireEvent.change(vat(), { target: { value: '123' } });
    act(() => {
      api.submit();
    });
    fireEvent.change(vat(), { target: { value: '456' } }); // typed during the save
    act(() => api.commit());
    expect(api.dirty).toBe(true);
    expect(vat().value).toBe('456');
    act(() => api.reset());
    expect(vat().value).toBe('123');
  });
});
