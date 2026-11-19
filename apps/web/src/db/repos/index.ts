export { catalogRepo, type ItemModifierGroup } from './catalog';
export { floorRepo } from './floor';
export { staffRepo, type PinStaff } from './staff';
export { settingsRepo } from './settings';
export {
  salesRepo,
  SalesError,
  SALES_ERROR_CODES,
  type SalesErrorCode,
  type OpenShiftInput,
  type SaveOrderInput,
  type OrderRef,
  type CancelOrderInput,
  type SettleOrderInput,
  type SettleResult,
  type RefundOrderInput,
  type RefundResult,
  type TableOccupancy,
} from './sales';
export * from './sales-hooks';
// M3 (contract M3.0; implemented by offline-sync-engineer in M3.3b)
export {
  shiftRepo,
  type CashMovementInput,
  type ClosePreview,
  type CloseShiftInput,
  type CloseShiftResult,
} from './shifts';
export * from './shifts-hooks';
export * from './kitchen-hooks';
