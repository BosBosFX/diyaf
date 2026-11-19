import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { REPORT_KINDS, REPORT_KIND_ROLES } from '@diyaf/shared';
import { PageHeader } from '../../components/ui/PageHeader';
import { useAuthStore } from '../../stores/auth-store';

/** Report picker. Shows only the kinds the signed-in role may read (REPORT_KIND_ROLES). */
export function ReportsListPage() {
  const { t } = useTranslation();
  const role = useAuthStore((s) => s.user?.role);
  const kinds = REPORT_KINDS.filter((k) => role && REPORT_KIND_ROLES[k].includes(role));
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title={t('reports.title')} subtitle={t('reports.subtitle')} />
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {kinds.map((k) => (
          <li key={k}>
            <Link
              to={`/admin/reports/${k}`}
              className="flex h-full min-h-24 flex-col gap-1 rounded-3xl border border-line bg-white p-5 active:border-primary active:bg-primary-soft"
            >
              <span className="text-xl font-bold text-primary">
                {t(`reports.kinds.${k}.title`)}
              </span>
              <span className="text-ink-soft">{t(`reports.kinds.${k}.desc`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
