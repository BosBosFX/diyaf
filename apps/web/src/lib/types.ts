// Local mirrors of ARCHITECTURE §3.1. Swap for @diyaf/shared schemas once exported.
export type Role = 'owner' | 'admin' | 'manager' | 'cashier' | 'kitchen';
export type DeviceType = 'pos' | 'kds';

export interface Me {
  id: string;
  tenantId: string;
  branchId: string | null;
  role: Role;
  nameAr: string;
  nameEn: string;
  email: string | null;
  deviceId: string | null;
  amr: 'pwd' | 'pin';
  tenant: { id: string; nameAr: string; nameEn: string };
}

export interface TokenResponse {
  accessToken: string;
  expiresIn: number;
  user: Me;
}

export interface DeviceDto {
  id: string;
  branchId: string;
  code: string;
  name: string;
  type: DeviceType;
  stationId: string | null;
  lastSeenAt: string | null;
  revokedAt: string | null;
  version: number;
}

export interface RegisterDeviceResponse {
  device: DeviceDto;
  deviceToken: string;
  invoiceChain: { lastCounter: number; lastHash: string };
}

export interface StaffTile {
  id: string;
  nameAr: string;
  nameEn: string;
  role: Role;
}

export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'TOKEN_EXPIRED'
  | 'INVALID_CREDENTIALS'
  | 'FORBIDDEN'
  | 'TENANT_MISMATCH'
  | 'DEVICE_REVOKED'
  | 'NOT_FOUND'
  | 'VERSION_CONFLICT'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'INTERNAL'
  | 'NETWORK'
  | 'UNKNOWN';
