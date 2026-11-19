import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './styles/index.css';
import './i18n';
import { router } from './router';
import { bootstrapSession } from './lib/session';
import { initAuthBroadcast } from './lib/api-client';
import { setDeviceRevokedHandler } from './sync/revoked';
import { startPullScheduler } from './sync/scheduler';

const queryClient = new QueryClient({
  defaultOptions: { queries: { refetchOnWindowFocus: false } },
});

initAuthBroadcast();
setDeviceRevokedHandler(() => void router.navigate('/device-setup', { replace: true }));
// Pulls as soon as bootstrapSession has loaded a device token, then on `online` and every 60 s.
startPullScheduler();
void bootstrapSession();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
