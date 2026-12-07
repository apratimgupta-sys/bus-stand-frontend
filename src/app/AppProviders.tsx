import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createAuthRepo } from '@/api/authRepo';
import { openDb } from '@/db/client';
import { requestPersistenceOnce } from '@/pwa/storage';
import { registerServiceWorker } from '@/pwa/register';
import { createDutyRepo } from '@/repos/dutyRepo';
import { useSessionStore } from '@/state/session';
import { syncScheduler } from '@/sync/syncScheduler';
import { ServicesContext, type Services } from './services';

/** Opens the database, reads the stored session, starts syncing for officers and registers the service worker. */
export function AppProviders({ children }: { children: ReactNode }) {
  const [services] = useState<Services>(() => {
    const db = openDb();
    return { db, auth: createAuthRepo(db), duty: createDutyRepo(db) };
  });
  const state = useSessionStore((s) => s.state);
  const ready = useSessionStore((s) => s.ready);

  useEffect(() => {
    void services.auth.restore().catch(() => {
      useSessionStore.setState({ state: 'signedOut', ready: true });
    });
  }, [services]);

  useEffect(() => {
    registerServiceWorker();
  }, []);

  // Syncing runs for the counter only; an admin session never pushes.
  useEffect(() => {
    if (!ready || state !== 'officer') return;
    syncScheduler.start({ db: services.db, auth: services.auth });
    return () => syncScheduler.stop();
  }, [ready, state, services]);

  // After the first successful sign-in, once.
  useEffect(() => {
    if (ready && (state === 'officer' || state === 'admin')) void requestPersistenceOnce();
  }, [ready, state]);

  const value = useMemo(() => services, [services]);
  return <ServicesContext.Provider value={value}>{children}</ServicesContext.Provider>;
}
