import type { TFunction } from 'i18next';
import { errorMessage } from '../../lib/errors';

/** SalesError / OrderMathError (both carry `code`) → translated sentence under `pos.errors`. */
export function salesErrorMessage(t: TFunction, err: unknown): string {
  if (
    err instanceof Error &&
    'code' in err &&
    typeof (err as { code: unknown }).code === 'string'
  ) {
    const code = (err as { code: string }).code;
    const text = t(`pos.errors.${code}`, { defaultValue: '' });
    if (text) return text;
  }
  if (err instanceof Error && err.name === 'ApiError') return errorMessage(t, err);
  return t('pos.errors.UNKNOWN');
}
