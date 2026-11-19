import {
  addDaysToBusinessDate,
  buildSalesByItem,
  buildSalesSummary,
  DASHBOARD_TOP_ITEMS,
  DASHBOARD_TREND_DAYS,
  type DashboardSummary,
} from '@diyaf/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { DbOrTx } from '../../db/client';
import { shifts } from '../../db/schema';
import type { UserAuth } from '../../plugins/auth';
import { AppError } from '../../plugins/errors';
import { itemAggregates, resolveScope, salesAggregates, tenantToday } from '../reports/service';

/** GET /dashboard/summary (§13.5): same builders as the reports, so the numbers agree. */
export async function dashboardSummary(
  db: DbOrTx,
  auth: UserAuth,
  requestedBranch?: string,
): Promise<DashboardSummary> {
  const scope = await resolveScope(db, auth, requestedBranch);
  const { today } = await tenantToday(db, auth.tenantId);
  const from = addDaysToBusinessDate(today, -(DASHBOARD_TREND_DAYS - 1));

  const [rows, itemRows, open] = await Promise.all([
    salesAggregates(db, scope, { from, to: today }),
    itemAggregates(db, scope, { from: today, to: today }),
    db
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(shifts)
      .where(
        and(
          eq(shifts.tenantId, scope.tenantId),
          scope.branchId ? eq(shifts.branchId, scope.branchId) : undefined,
          eq(shifts.status, 'open'),
          isNull(shifts.deletedAt),
        ),
      ),
  ]);

  const summary = buildSalesSummary({ from, to: today }, rows);
  const day = summary.days.at(-1);
  const prev = summary.days.at(-2);
  if (!day || !prev) throw new AppError('INTERNAL', 'Dashboard trend is incomplete');

  const topItems = buildSalesByItem(itemRows)
    .items.filter((i) => i.qty > 0)
    .sort((a, b) => b.qty - a.qty || b.total - a.total || (a.itemId < b.itemId ? -1 : 1))
    .slice(0, DASHBOARD_TOP_ITEMS)
    .map((i) => ({
      itemId: i.itemId,
      nameAr: i.nameAr,
      nameEn: i.nameEn,
      qty: i.qty,
      total: i.total,
    }));

  return {
    businessDate: today,
    branchId: scope.branchId,
    branch: scope.branch,
    generatedAt: new Date().toISOString(),
    currency: 'SAR',
    today: {
      sales: day.sales,
      refunds: day.refunds,
      netSales: day.netSales,
      orders: day.invoiceCount,
      averageTicket: day.averageTicket,
      vat: day.vat,
    },
    yesterday: { netSales: prev.netSales, orders: prev.invoiceCount },
    topItems,
    trend: summary.days.map((d) => ({
      businessDate: d.businessDate,
      netSales: d.netSales,
      orders: d.invoiceCount,
    })),
    openShifts: open[0]?.n ?? 0,
  };
}
