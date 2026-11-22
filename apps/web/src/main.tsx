import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './lib/query-client';
import './styles/index.css';
import './i18n';
import { router } from './router';
import { bootstrapSession } from './lib/session';
import { initAuthBroadcast } from './lib/api-client';
import {
  DEVICE_REVOKED_PATH,
  isRevokedWithUnsyncedOps,
  setDeviceRevokedHandler,
  shouldRedirectToRevoked,
} from './sync/revoked';
import { restoreAccessBlocked } from './sync/access-blocked';
import { startPullScheduler } from './sync/scheduler';
import { initMoneyDisplay } from './lib/money-display';
import { initInstallPrompt } from './lib/install-prompt';

// Stale lazy chunk after a redeploy: reload once (the flag prevents a loop).
window.addEventListener('vite:preloadError', () => {
  if (sessionStorage.getItem('diyaf.chunkReload')) return;
  sessionStorage.setItem('diyaf.chunkReload', '1');
  window.location.reload();
});

void initMoneyDisplay(); // riyal-sign font check (non-blocking); falls back to the text label
initInstallPrompt(); // captures beforeinstallprompt, which can fire before React mounts
initAuthBroadcast();
setDeviceRevokedHandler(() => void router.navigate(DEVICE_REVOKED_PATH, { replace: true }));
// Pulls as soon as bootstrapSession has loaded a device token, then on `online` and every 60 s.
startPullScheduler();
void bootstrapSession().then(async () => {
  if (
    (await isRevokedWithUnsyncedOps().catch(() => false)) &&
    shouldRedirectToRevoked(router.state.location.pathname)
  ) {
    await router.navigate(DEVICE_REVOKED_PATH, { replace: true });
  }
});

// M14 (#159): restore a persisted access block first, so a blocked POS never flashes the till.
void restoreAccessBlocked()
  .catch(() => undefined)
  .then(() =>
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </StrictMode>,
    ),
  );
