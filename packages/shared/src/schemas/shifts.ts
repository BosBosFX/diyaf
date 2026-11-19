import { z } from 'zod';
import {
  businessDateSchema,
  halalasSchema,
  pageSchema,
  paginationQuerySchema,
  uuidSchema,
} from './common';
import { cashMovementDtoSchema, shiftDtoObject, shiftStatusSchema } from './sales';
import { reportUserSchema, shiftReportSchema, signedHalalasSchema } from './shift-report';

/*
 * Shift READ APIs for the back office (M3.0). ARCHITECTURE §12.5. Same conventions as
 * GET /orders (§3.4): BO guard (owner|admin, amr=pwd), branch via resolveBranchId(?branchId=),
 * keyset on id DESC, cursor 'v1:<last id>', from/to filter business_date inclusively.
 */

/** GET /shifts?branchId=&from=&to=&status=&deviceId=&limit=&cursor= */
export const shiftsQuerySchema = paginationQuerySchema.extend({
  branchId: uuidSchema.optional(),
  from: businessDateSchema.optional(),
  to: businessDateSchema.optional(),
  status: shiftStatusSchema.optional(),
  deviceId: uuidSchema.optional(),
});
export type ShiftsQuery = z.infer<typeof shiftsQuerySchema>;

/** One row of the shift list: the ShiftDto without the Z blob, plus joins and server totals. */
export const shiftListItemSchema = shiftDtoObject.omit({ zSummary: true }).extend({
  deviceCode: z.string(),
  openedByUser: reportUserSchema,
  closedByUser: reportUserSchema.nullable(),
  closeApprovedByUser: reportUserSchema.nullable(),
  /** Server rows: simplified invoices with this shiftId, and Σ their total. */
  invoiceCount: z.number().int().nonnegative(),
  salesTotal: halalasSchema,
  /** shared expectedCash over the SERVER's rows (may differ from the device's while ops are unsynced). */
  serverExpectedCash: signedHalalasSchema,
});
export type ShiftListItem = z.infer<typeof shiftListItemSchema>;
export const shiftsPageSchema = pageSchema(shiftListItemSchema);
export type ShiftsPage = z.infer<typeof shiftsPageSchema>;

/** GET /shifts/:id */
export const shiftDetailSchema = z.object({
  shift: shiftListItemSchema,
  /** The Z the device printed (shifts.z_summary) for a closed shift; null while open. */
  zReport: shiftReportSchema.nullable(),
  /**
   * computeShiftReport over the SERVER's rows, always kind 'x' (generatedAt = now, no close
   * fields), for open AND closed shifts: a 'z' could not be built when the server's expected cash
   * differs from the device's (the approval rule would not hold). Compare serverReport.cash.expected
   * with shift.expectedCash to spot ops that never reached the server.
   */
  serverReport: shiftReportSchema,
  /** All cash movements of the shift, by createdAt. */
  cashMovements: z.array(cashMovementDtoSchema),
});
export type ShiftDetail = z.infer<typeof shiftDetailSchema>;
