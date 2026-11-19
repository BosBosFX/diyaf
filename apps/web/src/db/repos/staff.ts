import type { StaffDto } from '@diyaf/shared';
import { db } from '../dexie';

/** A user who can sign in on this device with a PIN. */
export type PinStaff = StaffDto & { pinHash: string };

export const staffRepo = {
  /** Active users with a PIN (pull already scopes them to this device's branch), by name. */
  async listPinStaff(locale: 'ar' | 'en' = 'ar'): Promise<PinStaff[]> {
    const rows = await db.users.toArray();
    const name = (u: StaffDto) => (locale === 'ar' ? u.nameAr : u.nameEn);
    return rows
      .filter((u): u is PinStaff => u.isActive && typeof u.pinHash === 'string' && !!u.pinHash)
      .sort((a, b) => name(a).localeCompare(name(b), locale));
  },

  getUser(id: string): Promise<StaffDto | undefined> {
    return db.users.get(id);
  },
};
