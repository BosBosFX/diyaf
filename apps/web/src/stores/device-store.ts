import { create } from 'zustand';
import { delMeta, getMeta, setMeta } from '../db/meta';

const TOKEN_KEY = 'deviceToken';
const INFO_KEY = 'deviceInfo';

export interface DeviceInfo {
  id: string;
  code: string;
  name: string;
  type: 'pos' | 'kds';
}

interface DeviceState {
  deviceToken: string | null;
  info: DeviceInfo | null;
  loaded: boolean;
  load: () => Promise<void>;
  register: (token: string, info: DeviceInfo) => Promise<void>;
  forget: () => Promise<void>;
}

export const useDeviceStore = create<DeviceState>((set) => ({
  deviceToken: null,
  info: null,
  loaded: false,
  load: async () => {
    try {
      const [deviceToken, info] = await Promise.all([
        getMeta<string>(TOKEN_KEY),
        getMeta<DeviceInfo>(INFO_KEY),
      ]);
      set({ deviceToken: deviceToken ?? null, info: info ?? null, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  register: async (token, info) => {
    await setMeta(TOKEN_KEY, token);
    await setMeta(INFO_KEY, info);
    set({ deviceToken: token, info });
  },
  forget: async () => {
    await delMeta(TOKEN_KEY);
    await delMeta(INFO_KEY);
    set({ deviceToken: null, info: null });
  },
}));
