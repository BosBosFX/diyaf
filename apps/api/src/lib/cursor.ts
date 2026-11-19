import { z } from 'zod';
import { AppError } from '../plugins/errors';

const CURSOR_RE = /^v1:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const uuid = z.string().uuid();

/** Keyset cursor `'v1:<last id>'` (ids are UUIDv7, so id DESC = newest first). Malformed -> 400. */
export function parseIdCursor(cursor: string | undefined): string | null {
  if (cursor === undefined) return null;
  const m = CURSOR_RE.exec(cursor);
  if (!m || !uuid.safeParse(m[1]).success)
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor', [
      { path: 'cursor', message: 'malformed' },
    ]);
  return (m[1] as string).toLowerCase();
}

export const makeIdCursor = (id: string): string => `v1:${id}`;
