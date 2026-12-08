import { Navigate, createBrowserRouter, type RouteObject } from 'react-router';
import AddBusScreen from '@/screens/AddBusScreen';
import CorrectEntryScreen from '@/screens/CorrectEntryScreen';
import CorrectPassScreen from '@/screens/CorrectPassScreen';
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
import { LoginGate, RequireDuty, RequireRole, RequireSignedIn, RootLayout } from './guards';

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
              { path: '/', element: <TodayScreen /> }, // ?view=bus for By bus
              { path: '/entry/new', element: <NewEntryScreen /> },
              { path: '/entry/:id', element: <EntryDetailScreen /> },
              { path: '/entry/:id/edit', element: <EditEntryScreen /> },
              { path: '/bus/new', element: <AddBusScreen /> },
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
          { path: '/admin', element: <DailyRecordScreen /> }, // ?date=YYYY-MM-DD
          { path: '/admin/entry/:id', element: <CorrectEntryScreen /> },
          { path: '/admin/passes', element: <PassDayScreen /> }, // ?date=YYYY-MM-DD&feeDiffers=true
          { path: '/admin/pass/:id', element: <CorrectPassScreen /> }, // ?date=YYYY-MM-DD
          { path: '/admin/manage/:tab', element: <ManageScreen /> }, // buses | vehicles | officers | password | rejected
        ],
      },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(appRoutes);
