import { t } from 'i18next';
import { useMemo } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useServices } from '@/app/services';
import type { BusChoice } from '@/components/BusSearchField';
import { EntryForm, type EntryValues } from '@/components/EntryForm';
import { createEntryRepo } from '@/repos/entryRepo';
import { useDutyOfficer } from '@/state/useDutyOfficer';
import { syncScheduler } from '@/sync/syncScheduler';

/** New entry: saved on this device first, uploaded by the background sync. */
export default function NewEntryScreen() {
  const { db, duty } = useServices();
  const navigate = useNavigate();
  const entries = useMemo(() => createEntryRepo(db), [db]);
  const officer = useDutyOfficer(duty);
  // The Add bus page (/bus/new) comes back here with the bus it added or found.
  const picked = (useLocation().state as { pickedBus?: BusChoice } | null)?.pickedBus;

  if (officer === undefined) return null;
  if (officer === null) return <Navigate to="/duty" replace />;

  async function save(v: EntryValues, next: boolean) {
    if (!officer) return;
    await entries.create({ busId: v.busId, officerId: officer.id, tickets: v.tickets, amountPaise: v.amountPaise });
    syncScheduler.nudge();
    if (!next) void navigate('/', { replace: true });
  }

  return (
    <EntryForm
      title={t('entry.newTitle')}
      officerName={officer.name}
      initial={picked ? { bus: picked, tickets: '', amount: '' } : undefined}
      allowNext
      backTo="/"
      onSubmit={save}
    />
  );
}
