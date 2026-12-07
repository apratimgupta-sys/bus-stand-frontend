import { registerSW } from 'virtual:pwa-register';
import { useUpdateStore } from './updateStore';

/** Registers the service worker. A new version only sets the flag; the user decides when to apply it. */
export function registerServiceWorker(): void {
  const updateSW = registerSW({
    onNeedRefresh() {
      useUpdateStore.setState({ needRefresh: true });
    },
  });
  useUpdateStore.setState({
    // The reload is armed by the click, not at start: the first install's clientsClaim also changes the
    // controller and must not reload. (workbox-window only reloads itself when a worker controlled the
    // page at registration, which a first-ever session did not have.)
    updateSW: async () => {
      navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
      await updateSW(false);
    },
  });
}
