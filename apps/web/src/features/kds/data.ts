import { useLiveQuery } from 'dexie-react-hooks';
import { catalogRepo, settingsRepo } from '../../db/repos';

/** Kitchen stations from Dexie (the KDS station filter options). `undefined` = loading. */
export const useKdsStations = () => useLiveQuery(() => catalogRepo.listStations(), []);

/** This device's own `stationId` (devices.station_id as last pulled); null = none, undefined = loading. */
export const useDeviceStationId = () =>
  useLiveQuery(async () => (await settingsRepo.getDevice())?.stationId ?? null, []);
