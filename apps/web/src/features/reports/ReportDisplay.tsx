import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { ReportHeader } from '@diyaf/shared';
import { A4Report } from '../../print/A4Report';
import { printA4 } from '../../print/a4';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { errorMessage } from '../../lib/errors';
import { formatDateTime } from '../../lib/format';
import { useAuthStore } from '../../stores/auth-store';
import { toast } from '../../stores/toast-store';
import { csvFilename, downloadCsv, reportToCsv } from './csv';
import type { ReportModel } from './model';
import { ReportTable } from './ReportTable';

/**
 * The result area of a report: table, empty state, CSV and A4 print actions. `getFullModel`
 * (journal only) loads every page first, so export and print never stop at the first page.
 */
export function ReportDisplay({
  model,
  header,
  title,
  balanced,
  getFullModel,
  footer,
}: {
  model: ReportModel;
  header: ReportHeader;
  title: string;
  /** Trial balance only. */
  balanced?: boolean;
  getFullModel?: () => Promise<ReportModel>;
  footer?: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const tenant = useAuthStore((s) => s.user?.tenant);
  const [busy, setBusy] = useState<'csv' | 'print' | null>(null);
  const [printModel, setPrintModel] = useState<ReportModel | null>(null);

  const branchName = header.branch
    ? lang === 'ar'
      ? header.branch.nameAr
      : header.branch.nameEn
    : t('reports.allBranches');

  const run = async (kind: 'csv' | 'print') => {
    setBusy(kind);
    try {
      const full = getFullModel ? await getFullModel() : model;
      if (kind === 'csv') {
        downloadCsv(
          csvFilename(model.kind, header.from, header.to),
          reportToCsv(full, t('reports.cols.section')),
        );
      } else {
        flushSync(() => setPrintModel(full));
        await printA4();
      }
    } catch (err) {
      toast.error((t) => errorMessage(t, err));
    } finally {
      setBusy(null);
    }
  };

  const note =
    balanced === undefined
      ? undefined
      : balanced
        ? t('reports.balanced')
        : t('reports.notBalanced');

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        {balanced !== undefined && <Badge tone={balanced ? 'green' : 'danger'}>{note}</Badge>}
        <div className="flex-1" />
        <Button
          variant="secondary"
          disabled={busy !== null || model.empty}
          onClick={() => void run('csv')}
        >
          {busy === 'csv' ? t('reports.exporting') : t('reports.exportCsv')}
        </Button>
        <Button disabled={busy !== null || model.empty} onClick={() => void run('print')}>
          {t('reports.print.action')}
        </Button>
      </div>
      {model.empty ? (
        <EmptyState title={t('reports.emptyTitle')} body={t('reports.emptyBody')} />
      ) : (
        <ReportTable model={model} />
      )}
      {footer}
      <A4Report
        model={printModel ?? model}
        header={{
          tenantName: tenant ? (lang === 'ar' ? tenant.nameAr : tenant.nameEn) : '',
          title,
          range: `${header.from} – ${header.to}`,
          branch: branchName,
          generatedAt: formatDateTime(header.generatedAt, lang === 'ar' ? 'ar' : 'en'),
          note,
        }}
      />
    </div>
  );
}
