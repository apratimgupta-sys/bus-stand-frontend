// The assets generator writes next to its source image; the app serves them from public/icons.
import { mkdirSync, renameSync, rmSync } from 'node:fs';

mkdirSync('public/icons', { recursive: true });
for (const f of ['pwa-192x192.png', 'pwa-512x512.png', 'maskable-icon-512x512.png', 'apple-touch-icon-180x180.png']) {
  renameSync(`design/${f}`, `public/icons/${f}`);
}
for (const f of ['pwa-64x64.png', 'favicon.ico']) rmSync(`design/${f}`, { force: true });
