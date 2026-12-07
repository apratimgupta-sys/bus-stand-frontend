import { createContext, useContext } from 'react';
import type { AuthRepo } from '@/api/authRepo';
import type { BusStandDb } from '@/db/client';
import type { createDutyRepo } from '@/repos/dutyRepo';

export interface Services {
  db: BusStandDb;
  auth: AuthRepo;
  duty: ReturnType<typeof createDutyRepo>;
}

export const ServicesContext = createContext<Services | null>(null);

export function useServices(): Services {
  const services = useContext(ServicesContext);
  if (!services) throw new Error('useServices needs AppProviders');
  return services;
}
