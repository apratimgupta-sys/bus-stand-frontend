import { create } from 'zustand';

interface UpdateStore {
  /** A new version is downloaded and waiting. */
  needRefresh: boolean;
  /** Activates the waiting version and reloads; set by registerServiceWorker. */
  updateSW: ((reloadPage?: boolean) => Promise<void>) | null;
}

export const useUpdateStore = create<UpdateStore>(() => ({ needRefresh: false, updateSW: null }));
