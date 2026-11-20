// All contract types come from @diyaf/shared (zod schemas are the single source of truth).
import type { z } from 'zod';
import type {
  ErrorCode as SharedErrorCode,
  createDeviceResponseSchema,
  deviceStaffResponseSchema,
} from '@diyaf/shared';

export type {
  AreaDto,
  BranchDto,
  CategoryDto,
  ConflictDetails,
  CreateAreaBody,
  CreateCategoryBody,
  CreateItemBody,
  CreateModifierBody,
  CreateModifierGroupBody,
  CreateStationBody,
  CreateTableBody,
  CreateUserBody,
  DeviceAdminDto,
  DeviceDto,
  DeviceType,
  ForbiddenDetails,
  ItemAdminDto,
  ItemModifierGroupLink,
  Me,
  ModifierDto,
  ModifierGroupAdminDto,
  Role,
  SettingsDto,
  StaffAdminDto,
  StationDto,
  TableDto,
  TenantDto,
  TokenResponse,
  UpdateAreaBody,
  UpdateCategoryBody,
  UpdateItemBody,
  UpdateModifierBody,
  UpdateModifierGroupBody,
  UpdateSettingsBody,
  UpdateStationBody,
  UpdateTableBody,
  UpdateUserBody,
  VersionConflictDetails,
} from '@diyaf/shared';

export type RegisterDeviceResponse = z.infer<typeof createDeviceResponseSchema>;
export type StaffTile = z.infer<typeof deviceStaffResponseSchema>['items'][number];

/** Server error codes plus two client-side ones. */
export type ErrorCode = SharedErrorCode | 'NETWORK' | 'UPSTREAM_UNAVAILABLE' | 'UNKNOWN';
