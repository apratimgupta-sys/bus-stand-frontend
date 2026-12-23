import { defineConfig, devices } from '@playwright/test';

/** Chromium only. Local runs without browser downloads: PLAYWRIGHT_CHROME_PATH=/usr/bin/google-chrome. */
const executablePath = process.env.PLAYWRIGHT_CHROME_PATH || undefined;

export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    serviceWorkers: 'allow',
    trace: 'retain-on-failure',
    // A phone: the counter and admin phone layouts.
    viewport: { width: 390, height: 844 },
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 390, height: 844 },
        launchOptions: executablePath ? { executablePath } : {},
      },
    },
  ],
  // Every build pins VITE_DEFAULT_LANGUAGE empty (English), so a developer's .env cannot change the tests.
  webServer: [
    {
      // The app talks to a fake origin; the specs answer it (e2e/mockApi.ts). This build has Ticket Entries on
      // (the counter and admin specs exercise them).
      command: 'VITE_DEFAULT_LANGUAGE= VITE_TICKET_ENTRIES=true VITE_API_BASE_URL=http://api.test npm run build && npm run preview -- --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 240_000,
    },
    {
      // The default build (Ticket Entries off), for e2e/ticketEntriesOff.spec.ts.
      command: 'VITE_DEFAULT_LANGUAGE= VITE_API_BASE_URL=http://api.test npx vite build --outDir dist-off --emptyOutDir && npx vite preview --bypass-lock --outDir dist-off --port 4174 --strictPort',
      url: 'http://localhost:4174',
      reuseExistingServer: !process.env.CI,
      timeout: 240_000,
    },
    {
      // The default build served under /bus-mis/ (as on RSCCL), for e2e/basePath.spec.ts.
      command:
        'VITE_DEFAULT_LANGUAGE= VITE_BASE_PATH=/bus-mis/ VITE_API_BASE_URL=http://api.test npx vite build --outDir dist-base --emptyOutDir && VITE_BASE_PATH=/bus-mis/ npx vite preview --bypass-lock --outDir dist-base --port 4175 --strictPort',
      url: 'http://localhost:4175/bus-mis/',
      reuseExistingServer: !process.env.CI,
      timeout: 240_000,
    },
  ],
});
