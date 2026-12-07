import { create } from 'zustand';

export type SessionState = 'signedOut' | 'officer' | 'admin' | 'expired';

interface SessionStore {
  state: SessionState;
  /** True once the stored session has been read at app start. */
  ready: boolean;
}

export const useSessionStore = create<SessionStore>(() => ({ state: 'signedOut', ready: false }));
