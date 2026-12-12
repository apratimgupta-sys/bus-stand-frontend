import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { openDb } from '@/db/client';
import { runBackgroundSync } from '@/pwa/swSync';
import { BACKGROUND_SYNC_TAG } from '@/sync/backgroundTag';
import { apiPathPattern } from '@/pwa/apiPath';

// The DOM lib is on for the app; these are the few worker types this file needs.
interface WorkerEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface SyncEvent extends WorkerEvent {
  readonly tag: string;
}
interface MessageEvt extends Event {
  readonly data: unknown;
}
interface WorkerScope {
  __WB_MANIFEST: Array<string | { url: string; revision: string | null }>;
  skipWaiting(): Promise<void>;
  addEventListener(type: 'sync', listener: (event: SyncEvent) => void): void;
  addEventListener(type: 'message', listener: (event: MessageEvt) => void): void;
}
const sw = self as unknown as WorkerScope;
// Workbox replaces the literal `self.__WB_MANIFEST` at build time.
const manifest = (self as unknown as Pick<WorkerScope, '__WB_MANIFEST'>).__WB_MANIFEST;

// The built app is precached; the API is never cached (its answers are the sync engine's business).
// Everything lives under the base path (`/`, or `/bus-mis/` on RSCCL), the API included.
const BASE = import.meta.env.BASE_URL;
cleanupOutdatedCaches();
precacheAndRoute(manifest);
registerRoute(new NavigationRoute(createHandlerBoundToURL(`${BASE}index.html`), { denylist: [apiPathPattern(BASE)] }));

clientsClaim();

// A new version waits until the user taps "Update" in the banner.
sw.addEventListener('message', (event) => {
  const data = event.data as { type?: string } | null;
  if (data?.type === 'SKIP_WAITING') void sw.skipWaiting();
});

// Background Sync: the same engine and database as the page. The engine holds the cross-tab lock itself,
// so this is not wrapped in withSyncLock (Web Locks are not re-entrant).
sw.addEventListener('sync', (event) => {
  if (event.tag !== BACKGROUND_SYNC_TAG) return;
  event.waitUntil(runBackgroundSync(openDb()));
});
