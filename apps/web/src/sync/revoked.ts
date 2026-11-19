import { useAuthStore } from '../stores/auth-store';
import { useDeviceStore } from '../stores/device-store';
import { useSyncStatus } from './status';

type Handler = () => void;
let onRevoked: Handler = () => undefined;

/** The app wires navigation here (main.tsx), so sync code stays free of router imports. */
export function setDeviceRevokedHandler(fn: Handler): void {
  onRevoked = fn;
}

/**
 * The server rejected the device token (401 DEVICE_REVOKED): drop the device binding and its
 * reference data (staff PIN hashes included), end any PIN session, then route to registration.
 * Unsynced DEV data and the outbox are kept.
 */
export async function handleDeviceRevoked(): Promise<void> {
  await useDeviceStore.getState().forget();
  if (useAuthStore.getState().user?.amr === 'pin') useAuthStore.getState().clear();
  useSyncStatus.setState({ revoked: true, pulling: false });
  onRevoked();
}
