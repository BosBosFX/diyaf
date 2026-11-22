/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd() + '/../..', '');
  const target = env.VITE_PROXY_TARGET || process.env.VITE_PROXY_TARGET || 'http://localhost:3000';
  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'brand/*'],
        manifest: {
          name: 'ضياف · Diyaf',
          short_name: 'ضياف',
          description: 'ضيافتك، بترتيب.',
          lang: 'ar',
          dir: 'rtl',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'any',
          theme_color: '#0B6653',
          background_color: '#F8F5EE',
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            {
              src: '/icons/maskable-512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        // ARCHITECTURE §10. The precache (app shell + self-hosted Tajawal woff2) lets the app boot
        // offline after the first load; menu images live in a runtime cache warmed after each pull.
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
          // §20.6: the platform console is online-only and never precached (`platform-*` chunks).
          globIgnores: ['**/platform-*'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [/^\/api(\/|$)/, /^\/uploads(\/|$)/],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              // Upload names are immutable (a new image gets a new name), so CacheFirst is safe.
              urlPattern: ({ url, sameOrigin }) =>
                sameOrigin && url.pathname.startsWith('/uploads/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'diyaf-images', // = IMAGE_CACHE in src/sync/image-cache.ts
                expiration: {
                  maxEntries: 200,
                  maxAgeSeconds: 60 * 60 * 24 * 60,
                  purgeOnQuotaError: true,
                },
                cacheableResponse: { statuses: [200] },
              },
            },
            // No route for /api: requests bypass the service worker entirely (never cached, and
            // long-lived SSE streams are not proxied through the worker).
          ],
        },
      }),
    ],
    build: {
      rollupOptions: {
        output: {
          // §20.6: every lazy console chunk is named `platform-*` so `workbox.globIgnores` keeps it
          // out of the precache. (routes.tsx stays in the entry: it only holds the lazy imports.)
          chunkFileNames: (chunk: { moduleIds: string[] }) =>
            chunk.moduleIds.some((id) =>
              /\/src\/(features\/platform\/(?!routes\.)|lib\/platform-api|stores\/platform-auth-store)/.test(
                id,
              ),
            )
              ? 'assets/platform-[name]-[hash].js'
              : 'assets/[name]-[hash].js',
          // §14.8: keep third-party code out of the entry so the POS chunk stays small. React is
          // its own long-lived chunk; the rest of node_modules shared by the entry is `vendor`.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
            // react-router + react-dom together would exceed the 500 kB chunk warning.
            if (/node_modules\/react-router\//.test(id)) return 'vendor-router';
            return 'vendor';
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: Number(env.WEB_PORT || 5173),
      strictPort: true,
      proxy: {
        '/api': { target, changeOrigin: true, xfwd: true },
        '/uploads': { target, changeOrigin: true },
      },
      watch: process.env.CHOKIDAR_USEPOLLING ? { usePolling: true } : undefined,
    },
    test: {
      environment: 'jsdom',
      globals: true,
      passWithNoTests: true,
      setupFiles: ['./src/test/setup.ts'],
      css: false,
    },
  };
});
