import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router';
import { COUNTER_HOME } from '@/config/features';
import { UpdateBanner } from '@/components/UpdateBanner';
import { useSessionStore, type SessionState } from '@/state/session';
import { useServices } from './services';

export const homeFor = (state: SessionState): string => (state === 'admin' ? '/admin/dashboard' : state === 'officer' ? COUNTER_HOME : '/login');

/** Top of every route: the update banner (not over an entry form), and nothing else until the stored session has been read. */
export function RootLayout() {
  const ready = useSessionStore((s) => s.ready);
  const { pathname } = useLocation();
  return (
    <>
      <UpdateBanner pathname={pathname} />
      {ready ? <Outlet /> : null}
    </>
  );
}

/** /login: people who are already signed in go home. */
export function LoginGate() {
  const state = useSessionStore((s) => s.state);
  if (state === 'officer' || state === 'admin') return <Navigate to={homeFor(state)} replace />;
  return <Outlet />;
}

/** Signed out or expired -> /login; the other role -> its own home. */
export function RequireRole({ role }: { role: 'officer' | 'admin' }) {
  const state = useSessionStore((s) => s.state);
  if (state !== 'officer' && state !== 'admin') return <Navigate to="/login" replace />;
  if (state !== role) return <Navigate to={homeFor(state)} replace />;
  return <Outlet />;
}

/** Screens both roles use (Settings): signed out or expired -> /login. */
export function RequireSignedIn() {
  const state = useSessionStore((s) => s.state);
  if (state !== 'officer' && state !== 'admin') return <Navigate to="/login" replace />;
  return <Outlet />;
}

/** Counter screens other than /duty need an officer on duty. Checked again on every navigation. */
export function RequireDuty() {
  const { duty } = useServices();
  const { pathname } = useLocation();
  const [checked, setChecked] = useState<{ path: string; onDuty: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    duty
      .current()
      .then((o) => o !== null)
      .catch(() => false)
      .then((onDuty) => {
        if (live) setChecked({ path: pathname, onDuty });
      });
    return () => {
      live = false;
    };
  }, [duty, pathname]);

  if (!checked || checked.path !== pathname) return null;
  return checked.onDuty ? <Outlet /> : <Navigate to="/duty" replace />;
}
