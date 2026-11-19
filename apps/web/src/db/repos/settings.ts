import type { BranchDto, DeviceDto, TenantDto } from '@diyaf/shared';
import { db } from '../dexie';

export const settingsRepo = {
  async getTenant(): Promise<TenantDto | undefined> {
    return db.tenant.toCollection().first();
  },
  /** The device's branch (pull sends only that one). */
  async getBranch(): Promise<BranchDto | undefined> {
    return db.branches.toCollection().first();
  },
  /** This device's own row as last pulled. */
  async getDevice(): Promise<DeviceDto | undefined> {
    return db.devices.toCollection().first();
  },
};
