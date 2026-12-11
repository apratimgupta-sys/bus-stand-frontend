import type { ReactNode } from 'react';
import { Navigate, createBrowserRouter, useLocation, type RouteObject } from 'react-router';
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

/** `/admin` (the Daily record) opens on the passes when Ticket Entries are off; the date stays. */
function AdminHomeRedirect() {
  const { search } = useLocation();
  return <Navigate to={`/admin/passes${search}`} replace />;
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
          { path: '/admin', element: TICKET_ENTRIES_ENABLED ? <DailyRecordScreen /> : <AdminHomeRedirect /> }, // ?date=YYYY-MM-DD
          // The correction is a dialog over the day's list: the same screen, so the list stays mounted while it opens and closes.
          ticketRoute('/admin/entry/:id', <DailyRecordScreen />, '/admin/passes'), // ?date=YYYY-MM-DD
          { path: '/admin/passes', element: <PassDayScreen /> }, // ?date=YYYY-MM-DD&feeDiffers=true
          { path: '/admin/pass/:id', element: <PassDayScreen /> }, // ?date=YYYY-MM-DD&feeDiffers=true
          { path: '/admin/manage/:tab', element: <ManageScreen /> }, // buses | vehicles | officers | password | rejected
        ],
      },
      { path: '*', element: <Navigate to={COUNTER_HOME} replace /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(appRoutes);
