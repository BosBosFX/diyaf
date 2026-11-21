/*
 * M6 P2-24 + X1 (ARCHITECTURE §15.2.4): "return to the same route after PIN". owner: frontend-dev group E (M6.3c). Pure, unit-tested.
 *
 * RequireSession redirects to /pin with `state: { from: { pathname, search } }` (only when it
 * sends a signed-out user to /pin). PinLogin carries `from` through the staff-pick step and,
 * after a successful PIN, navigates to returnPathFor(from, user) ?? landingFor(user, true).
 */
import { KDS_ROLES, POS_ROLES } from '@diyaf/shared';
import type { Role } from '../lib/types';

export interface ReturnFrom {
  pathname: string;
  search?: string;
}

const inList = (list: readonly string[], role: Role) => list.includes(role);

/**
 * The path to return to after a PIN login, or null to use landingFor():
 *  - allowed only for '/pos' and '/pos/**' when role is in POS_ROLES, and '/kds' when role is in
 *    KDS_ROLES; '/pos/receipt/:id' and '/pos/shift/report/:id' are included (an interrupted print
 *    can be repeated; `?autoprint=1` is kept as is, because ReceiptPage removes it after printing);
 *  - never '/pin', '/login', '/admin/**', '/device-setup', '/device-revoked', or anything that is
 *    not a same-app absolute path (single leading '/', no '//', no scheme, no backslash, no '..');
 *  - returns pathname + search (search only if it starts with '?').
 */
export function returnPathFor(
  from: ReturnFrom | null | undefined,
  user: { role: Role; amr: 'pwd' | 'pin' },
): string | null {
  if (!from || typeof from.pathname !== 'string') return null;
  const { pathname } = from;
  if (!pathname.startsWith('/') || pathname.startsWith('//')) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f:]/.test(pathname) || pathname.split('/').includes('..')) return null;

  const isPos = pathname === '/pos' || pathname.startsWith('/pos/');
  const isKds = pathname === '/kds' || pathname === '/kds/';
  if (isPos ? !inList(POS_ROLES, user.role) : !(isKds && inList(KDS_ROLES, user.role))) return null;

  const search = typeof from.search === 'string' && from.search.startsWith('?') ? from.search : '';
  return pathname + search;
}
