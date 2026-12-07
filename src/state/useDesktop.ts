import { useSyncExternalStore } from 'react';

/** The design system's desktop breakpoint (`bp-desktop`). */
export const DESKTOP_QUERY = '(min-width: 960px)';

const query = (): MediaQueryList | null => (typeof window.matchMedia === 'function' ? window.matchMedia(DESKTOP_QUERY) : null);

function subscribe(onChange: () => void): () => void {
  const mq = query();
  mq?.addEventListener('change', onChange);
  return () => mq?.removeEventListener('change', onChange);
}

/** True from 960px: the Daily record becomes a table and a correction opens beside it. */
export function useDesktop(): boolean {
  return useSyncExternalStore(subscribe, () => query()?.matches ?? false, () => false);
}
