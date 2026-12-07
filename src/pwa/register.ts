import { registerSW } from 'virtual:pwa-register';
import { useUpdateStore } from './updateStore';

/** Registers the service worker. A new version only sets the flag; the user decides when to apply it. */
export function registerServiceWorker(): void {
  const updateSW = registerSW({
    onNeedRefresh() {
      useUpdateStore.setState({ needRefresh: true });
    },
  });
  useUpdateStore.setState({ updateSW });
}
