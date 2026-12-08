import { act } from '@testing-library/react';

type Navigate = (...args: never[]) => Promise<void>;

/**
 * Holds the router's navigations, as when a route transition is still running (a lazy chunk loading):
 * the old screen stays mounted and tappable. `release` runs the held navigations.
 */
export function holdNavigation(router: { navigate: Navigate }) {
  const real = router.navigate.bind(router) as (...args: unknown[]) => Promise<void>;
  const held: unknown[][] = [];
  router.navigate = ((...args: unknown[]) => {
    held.push(args);
    return Promise.resolve();
  }) as Navigate;
  return {
    held,
    async release() {
      router.navigate = real as Navigate;
      await act(async () => {
        for (const args of held.splice(0)) await real(...args);
      });
    },
  };
}
