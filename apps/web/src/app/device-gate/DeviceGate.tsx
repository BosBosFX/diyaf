import { Outlet } from 'react-router';
import { useDeviceClass } from '../../lib/device-class';
import { GateBlockedContext } from './blocked-context';
import { DeviceBlockScreen, DeviceNarrowScreen, type GateSurface } from './screens';

export type { GateSurface };

/**
 * Layout route (ARCHITECTURE §17.2). Hides, never unmounts, the gated subtree: the wrapper and the
 * Outlet keep the same type and position in every state, so SellPage's unmount flush, the cart,
 * the KDS stream and dialogs are untouched. narrow=false: the 'narrow' class renders normally.
 */
export function DeviceGate({ surface, narrow = true }: { surface: GateSurface; narrow?: boolean }) {
  const cls = useDeviceClass();
  const gated = cls === 'handset' || (narrow && cls === 'narrow');
  return (
    <>
      <div
        data-testid="device-gate-content"
        className={gated ? 'hidden' : 'contents'}
        inert={gated}
        aria-hidden={gated || undefined}
      >
        <GateBlockedContext.Provider value={gated}>
          <Outlet />
        </GateBlockedContext.Provider>
      </div>
      {cls === 'handset' && <DeviceBlockScreen surface={surface} />}
      {cls === 'narrow' && narrow && <DeviceNarrowScreen surface={surface} />}
    </>
  );
}
