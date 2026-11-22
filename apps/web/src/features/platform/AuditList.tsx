import { useTranslation } from 'react-i18next';
import type { PlatformAuditEntry } from '@diyaf/shared';
import { DateTime } from '../../components/ui/DateTime';

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
const show = (v: unknown) =>
  v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v);

/** before/after as a key/value diff: only the keys that changed (or all keys of a one-sided snapshot). */
export function AuditDiff({ before, after }: { before: unknown; after: unknown }) {
  const b = asRecord(before);
  const a = asRecord(after);
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]),
  );
  if (keys.length === 0) return null;
  return (
    <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm" dir="ltr">
      {keys.map((k) => (
        <div key={k} className="contents">
          <dt className="font-medium text-ink-soft">{k}</dt>
          <dd className="[overflow-wrap:anywhere]">
            <span className="text-danger">{show(b[k])}</span>
            {' → '}
            <span className="text-primary-dark">{show(a[k])}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function AuditList({
  items,
  showTenant = false,
}: {
  items: PlatformAuditEntry[];
  showTenant?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ul className="flex flex-col divide-y divide-line">
      {items.map((e) => (
        <li key={e.id} data-testid="audit-row" className="py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-bold">
              {t(`platform.audit.actions.${e.action}`, { defaultValue: e.action })}
            </span>
            <span className="text-sm text-ink-soft">
              <DateTime iso={e.at} />
            </span>
          </div>
          <p className="text-sm text-ink-soft">
            <bdi dir="ltr">{e.actorEmail}</bdi>
            {showTenant && e.tenantNameEn && <> · {e.tenantNameEn}</>}
          </p>
          <AuditDiff before={e.before} after={e.after} />
        </li>
      ))}
    </ul>
  );
}
