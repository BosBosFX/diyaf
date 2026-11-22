import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

export type FieldErrors<V> = Partial<Record<Extract<keyof V, string>, string>>;

export interface FieldErrorsApi {
  error(field: string): string | null;
  /** Call from your own setter (CHANGE event). */
  change(field: string): void;
  onBlur(field: string): () => void;
  submit(): boolean;
  setServerErrors(errors: Record<string, string>): void;
  /** RESET / COMMIT. */
  reset(): void;
  formRef: RefObject<HTMLFormElement | null>;
}

interface St {
  edited: ReadonlySet<string>;
  armed: ReadonlySet<string>;
  server: Readonly<Record<string, string>>;
}
const EMPTY: St = { edited: new Set(), armed: new Set(), server: {} };

function focusFirstInvalid(form: HTMLFormElement | null) {
  if (!form || typeof requestAnimationFrame === 'undefined') return;
  requestAnimationFrame(() => {
    const el = form.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (!el) return;
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    el.focus({ preventScroll: true });
  });
}

/**
 * Validation timing (M15-SPEC B11): no error while typing, shown on blur of an edited field or on
 * submit, cleared live once the value is valid again.
 */
export function useFieldErrors(liveErrors: Record<string, string>): FieldErrorsApi {
  const [st, setSt] = useState<St>(EMPTY);
  const live = useRef(liveErrors);
  useLayoutEffect(() => {
    live.current = liveErrors;
  });
  const formRef = useRef<HTMLFormElement | null>(null);

  const error = (field: string): string | null =>
    st.server[field] ?? (st.armed.has(field) ? (liveErrors[field] ?? null) : null);

  const change = useCallback((field: string) => {
    setSt((p) => {
      const edited = new Set(p.edited).add(field);
      let server = p.server;
      if (field in server) {
        const { [field]: _drop, ...rest } = server;
        server = rest;
      }
      return { ...p, edited, server };
    });
  }, []);

  const onBlur = useCallback(
    (field: string) => () => {
      setSt((p) => {
        if (!p.edited.has(field)) return p;
        const armed = new Set(p.armed);
        if (live.current[field]) armed.add(field);
        else armed.delete(field);
        return { ...p, armed };
      });
    },
    [],
  );

  const submit = useCallback(() => {
    const keys = Object.keys(live.current).filter((k) => live.current[k]);
    if (keys.length === 0) return true;
    setSt((p) => ({ ...p, armed: new Set([...p.armed, ...keys]) }));
    focusFirstInvalid(formRef.current);
    return false;
  }, []);

  const setServerErrors = useCallback((errors: Record<string, string>) => {
    setSt((p) => ({
      ...p,
      server: errors,
      armed: new Set([...p.armed, ...Object.keys(errors)]),
    }));
    focusFirstInvalid(formRef.current);
  }, []);

  const reset = useCallback(() => setSt(EMPTY), []);

  return { error, change, onBlur, submit, setServerErrors, reset, formRef };
}

export interface FormApi<V> {
  values: V;
  set<K extends keyof V>(field: K, value: V[K]): void;
  dirty: boolean;
  error(field: Extract<keyof V, string>): string | null;
  onBlur(field: Extract<keyof V, string>): () => void;
  submit(): boolean;
  setServerErrors(errors: Record<string, string>): void;
  reset(): void;
  commit(saved?: V): void;
  formRef: RefObject<HTMLFormElement | null>;
}

const same = (a: unknown, b: unknown) =>
  a === b || (typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b));

export function useForm<V extends Record<string, unknown>>(opts: {
  initial: V;
  validate: (values: V) => FieldErrors<V>;
}): FormApi<V> {
  const [values, setValues] = useState<V>(opts.initial);
  const [baseline, setBaseline] = useState<V>(opts.initial);
  const valuesRef = useRef<V>(values);
  const baselineRef = useRef<V>(baseline);
  const submittedRef = useRef<V | null>(null);

  const live = opts.validate(values) as Record<string, string>;
  const fe = useFieldErrors(live);

  const dirty = (Object.keys(values) as (keyof V)[]).some((k) => !same(values[k], baseline[k]));

  const set = useCallback(
    <K extends keyof V>(field: K, value: V[K]) => {
      valuesRef.current = { ...valuesRef.current, [field]: value };
      setValues(valuesRef.current);
      fe.change(field as string);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fe.change],
  );

  const reset = useCallback(() => {
    valuesRef.current = baselineRef.current;
    setValues(baselineRef.current);
    fe.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fe.reset]);

  const commit = useCallback(
    (saved?: V) => {
      // Default: the values that were submitted, so edits typed during the save stay dirty.
      const next = saved ?? submittedRef.current ?? valuesRef.current;
      submittedRef.current = null;
      baselineRef.current = next;
      setBaseline(next);
      if (saved) {
        valuesRef.current = next;
        setValues(next);
      }
      fe.reset();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [fe.reset],
  );

  return {
    values,
    set,
    dirty,
    error: (f) => fe.error(f),
    onBlur: (f) => fe.onBlur(f),
    submit: () => {
      submittedRef.current = valuesRef.current;
      return fe.submit();
    },
    setServerErrors: fe.setServerErrors,
    reset,
    commit,
    formRef: fe.formRef,
  };
}
