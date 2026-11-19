import { create } from 'zustand';
import {
  bindDevice,
  clearDeviceBinding,
  getMeta,
  type DeviceInfo,
  type InvoiceChain,
} from '../db/dexie';

export type { DeviceInfo } from '../db/dexie';

interface DeviceState {
  deviceToken: string | null;
  info: DeviceInfo | null;
  loaded: boolean;
  load: () => Promise<void>;
  register: (token: string, info: DeviceInfo, invoiceChain?: InvoiceChain) => Promise<void>;
  /** Drop the device binding (token, info, cursor, reference data). Unsynced DEV data is kept. */
  forget: () => Promise<void>;
}

export const useDeviceStore = create<DeviceState>((set) => ({
  deviceToken: null,
  info: null,
  loaded: false,
  load: async () => {
    try {
      const [deviceToken, info] = await Promise.all([getMeta('deviceToken'), getMeta('device')]);
      set({ deviceToken: deviceToken ?? null, info: info ?? null, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  register: async (token, info, invoiceChain) => {
    await bindDevice(token, info, invoiceChain);
    set({ deviceToken: token, info });
  },
  forget: async () => {
    set({ deviceToken: null, info: null });
    await clearDeviceBinding();
  },
}));
