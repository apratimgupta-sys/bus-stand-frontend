import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { basePath } from './src/config/basePath';

// `/` (Render) unless VITE_BASE_PATH says otherwise, e.g. `/bus-mis/` on RSCCL. One setting drives the asset
// URLs, the router (import.meta.env.BASE_URL), the service worker's fallback and scope, and the manifest.
const base = basePath(process.env.VITE_BASE_PATH);

export default defineConfig({
  base,
  plugins: [
    react(),
    // Not in the test run: the tests mock 'virtual:pwa-register'.
    ...(process.env.VITEST
      ? []
      : [
          VitePWA({
            strategies: 'injectManifest',
            registerType: 'prompt',
            srcDir: 'src',
            filename: 'sw.ts',
            injectRegister: false,
            includeAssets: ['icons/apple-touch-icon-180x180.png'],
            manifest: {
              id: base,
              name: 'Bus Stand MIS',
              short_name: 'Bus Stand',
              description: 'Record buses, tickets and collection for the day.',
              display: 'standalone',
              orientation: 'any',
              categories: ['business', 'productivity'],
              start_url: base,
              scope: base,
              theme_color: '#0B5CAD',
              background_color: '#F5F6F8',
              lang: 'en-IN',
              icons: [
                { src: 'icons/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
                { src: 'icons/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
                { src: 'icons/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
              ],
            },
            injectManifest: {
              rollupFormat: 'iife',
              // Fonts: the latin and latin-ext Inter files and the Devanagari one (Hindi); other subsets are not used.
              globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}', '**/inter-latin-*.woff2', '**/inter-latin-ext-*.woff2', '**/noto-sans-devanagari-devanagari-wght-*.woff2'],
              globIgnores: ['**/inter-{cyrillic,cyrillic-ext,greek,greek-ext,vietnamese}-*.woff2'],
            },
          }),
        ]),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      ...(process.env.VITEST
        ? { 'virtual:pwa-register': fileURLToPath(new URL('./test/helpers/pwaRegisterStub.ts', import.meta.url)) }
        : {}),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./test/setup.ts'],
    include: ['test/**/*.test.{ts,tsx}'],
    exclude: ['e2e/**', 'node_modules/**'],
    css: false,
    // Ticket Entries on: the tests exercise their screens. Flag-off tests mock '@/config/features'.
    // Default language unset, whatever the shell or .env says: the tests run in English.
    env: { VITE_TICKET_ENTRIES: 'true', VITE_DEFAULT_LANGUAGE: '' },
  },
});
