import { registerSW } from 'virtual:pwa-register';
import { useUpdateStore } from './updateStore';

/** Registers the service worker. A new version only sets the flag; the user decides when to apply it. */
export function registerServiceWorker(): void {
  const updateSW = registerSW({
    onNeedRefresh() {
      useUpdateStore.setState({ needRefresh: true });
    },
  });
  let armed = false;
  const reload = () => location.reload();
  useUpdateStore.setState({
    // The reload is armed by the click, not at start: the first install's clientsClaim also changes the
    // controller and must not reload. (workbox-window only reloads itself when a worker controlled the
    // page at registration, which a first-ever session did not have.)
    updateSW: async () => {
      if (armed) return; // a second tap while the first is in flight
      armed = true;
      navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true });
      try {
        await updateSW(false);
      } catch (e) {
        // Not applied: a later controller change must not reload without a tap.
        navigator.serviceWorker.removeEventListener('controllerchange', reload);
        armed = false;
        throw e;
      }
    },
  });
}
