/**
 * Navigations the service worker must leave to the network: the API under `base`
 * (`/api/...` at the root, `/bus-mis/api/...` on RSCCL). They never get the cached app shell.
 */
export function apiPathPattern(base: string): RegExp {
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped}api(/|$)`);
}
