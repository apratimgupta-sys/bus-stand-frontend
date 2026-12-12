import { t } from 'i18next';
import { lazy, Suspense, type ReactNode } from 'react';
import { Navigate, createBrowserRouter, useLocation, useParams, type RouteObject } from 'react-router';
import AddBusScreen from '@/screens/AddBusScreen';
import DailyRecordScreen from '@/screens/DailyRecordScreen';
import DutyScreen from '@/screens/DutyScreen';
import EditEntryScreen from '@/screens/EditEntryScreen';
import EntryDetailScreen from '@/screens/EntryDetailScreen';
import LoginScreen from '@/screens/LoginScreen';
import ManageScreen from '@/screens/ManageScreen';
import NewEntryScreen from '@/screens/NewEntryScreen';
import NewPassScreen from '@/screens/NewPassScreen';
import PassDayScreen from '@/screens/PassDayScreen';
import PassDetailScreen from '@/screens/PassDetailScreen';
import PassTodayScreen from '@/screens/PassTodayScreen';
import SettingsScreen from '@/screens/SettingsScreen';
import TodayScreen from '@/screens/TodayScreen';
import { COUNTER_HOME, TICKET_ENTRIES_ENABLED } from '@/config/features';
import { LoginGate, RequireDuty, RequireRole, RequireSignedIn, RootLayout } from './guards';

/** Ticket Entries routes: the screens when the module is on, otherwise a redirect to Vehicle Pass. */
const ticketRoute = (path: string, element: ReactNode, elseTo = '/pass'): RouteObject => ({
  path,
  element: TICKET_ENTRIES_ENABLED ? element : <Navigate to={elseTo} replace />,
});

// The dashboard (and its charts) is its own chunk, so it stays out of the entry bundle and loads only when an admin opens it. The service worker still precaches it (about 10 kB gzip).
const DashboardScreen = lazy(() => import('@/screens/admin/DashboardScreen'));

function DashboardRoute() {
  return (
    <Suspense
      fallback={
        <div className="ds-empty ds-empty--plain" role="status">
          <p className="ds-empty__body">{t('admin.loading')}</p>
        </div>
      }
    >
      <DashboardScreen />
    </Suspense>
  );
}

/**
 * `/admin` is the dashboard. `/admin?date=` and `/admin/entry/:id` are the Ticket Entries day and its correction (both
 * render the one element, so the day stays mounted under the correction dialog); with Ticket Entries off they go to
 * the passes instead (the date stays on `/admin`).
 */
function AdminDay() {
  const { search } = useLocation();
  const { id } = useParams();
  if (!id && !new URLSearchParams(search).has('date')) return <Navigate to="/admin/dashboard" replace />;
  if (!TICKET_ENTRIES_ENABLED) return <Navigate to={id ? '/admin/passes' : `/admin/passes${search}`} replace />;
  return <DailyRecordScreen />;
}

export const appRoutes: RouteObject[] = [
  {
    element: <RootLayout />,
    children: [
      { element: <LoginGate />, children: [{ path: '/login', element: <LoginScreen /> }] },
      // Both roles
      { element: <RequireSignedIn />, children: [{ path: '/settings', element: <SettingsScreen /> }] },
      {
        // Counter (Officer)
        element: <RequireRole role="officer" />,
        children: [
          { path: '/duty', element: <DutyScreen /> },
          {
            element: <RequireDuty />,
            children: [
              ticketRoute('/', <TodayScreen />), // ?view=bus for By bus
              ticketRoute('/entry/new', <NewEntryScreen />),
              ticketRoute('/entry/:id', <EntryDetailScreen />),
              ticketRoute('/entry/:id/edit', <EditEntryScreen />),
              ticketRoute('/bus/new', <AddBusScreen />),
              { path: '/pass', element: <PassTodayScreen /> },
              { path: '/pass/new', element: <NewPassScreen /> },
              { path: '/pass/:id', element: <PassDetailScreen /> },
            ],
          },
        ],
      },
      {
        // Admin
        element: <RequireRole role="admin" />,
        children: [
          { path: '/admin', element: <AdminDay /> }, // the dashboard; ?date=YYYY-MM-DD is the Daily record of that day
          { path: '/admin/dashboard', element: <DashboardRoute /> }, // ?range=7d | from=&to= &type= &shift= &officer=
          // The correction is a dialog over the day's list: the same screen, so the list stays mounted while it opens and closes.
          { path: '/admin/entry/:id', element: <AdminDay /> }, // ?date=YYYY-MM-DD
          { path: '/admin/passes', element: <PassDayScreen /> }, // ?date=YYYY-MM-DD&feeDiffers=true
          { path: '/admin/pass/:id', element: <PassDayScreen /> }, // ?date=YYYY-MM-DD&feeDiffers=true
          { path: '/admin/manage/:tab', element: <ManageScreen /> }, // buses | vehicles | officers | password | rejected
        ],
      },
      { path: '*', element: <Navigate to={COUNTER_HOME} replace /> },
    ],
  },
];

/** Routes live under the build's base path (`/`, or `/bus-mis/` on RSCCL); route paths stay as they are. */
export const createAppRouter = () => createBrowserRouter(appRoutes, { basename: import.meta.env.BASE_URL });
