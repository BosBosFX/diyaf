import type { RouteObject } from 'react-router';

/**
 * M14 platform console routes (ARCHITECTURE §20.6, decision #163). Every module is LAZY so it
 * lands in a `platform-*` chunk (vite.config manualChunks) that Workbox does not precache. The
 * console never reads the tenant auth store and never sends a tenant token: it uses
 * lib/platform-api.ts + stores/platform-auth-store.ts. M14.3b spreads this list into router.tsx.
 */
export const platformRoutes: RouteObject[] = [
  {
    path: '/platform/login',
    lazy: async () => ({ Component: (await import('./LoginPage')).LoginPage }),
  },
  {
    path: '/platform',
    lazy: async () => ({ Component: (await import('./PlatformLayout')).PlatformLayout }),
    children: [
      {
        index: true,
        lazy: async () => ({ Component: (await import('./TenantsPage')).TenantsPage }),
      },
      {
        path: 'tenants/new',
        lazy: async () => ({ Component: (await import('./NewTenantPage')).NewTenantPage }),
      },
      {
        path: 'tenants/:id',
        lazy: async () => ({ Component: (await import('./TenantDetailPage')).TenantDetailPage }),
      },
      { path: 'ai', lazy: async () => ({ Component: (await import('./AiSettingsPage')).AiSettingsPage }) },
      {
        path: 'ai/usage',
        lazy: async () => ({ Component: (await import('./AiUsagePage')).AiUsagePage }),
      },
      { path: 'audit', lazy: async () => ({ Component: (await import('./AuditPage')).AuditPage }) },
      {
        path: 'account',
        lazy: async () => ({ Component: (await import('./AccountPage')).AccountPage }),
      },
    ],
  },
];
