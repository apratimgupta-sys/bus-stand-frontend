import { t } from 'i18next';
import { useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router';
import { useServices } from '@/app/services';
import { BackHeader } from '@/components/BackHeader';
import { EntryForm, type EntryFormInitial, type EntryValues } from '@/components/EntryForm';
import { Icon } from '@/components/Icon';
import { istDate } from '@/core/businessDate';
import { paiseToInput } from '@/core/display';
import { createEntryRepo } from '@/repos/entryRepo';
import { useDutyOfficer } from '@/state/useDutyOfficer';
import { syncScheduler } from '@/sync/syncScheduler';

type Loaded = { kind: 'loading' } | { kind: 'missing' } | { kind: 'locked' } | { kind: 'ready'; initial: EntryFormInitial };

/** Edit an entry from today: the New entry form, filled in. Only changed fields are queued. */
export default function EditEntryScreen() {
  const { id = '' } = useParams();
  const { db, duty } = useServices();
  const navigate = useNavigate();
  const entries = useMemo(() => createEntryRepo(db), [db]);
  const officer = useDutyOfficer(duty);
  const [loaded, setLoaded] = useState<Loaded>({ kind: 'loading' });
  const back = `/entry/${id}`;

  // Read once: the form keeps what the officer types, a later sync must not overwrite it.
  useEffect(() => {
    let cancelled = false;
    entries
      .get(id)
      .catch(() => null)
      .then((e): Loaded => {
        if (!e) return { kind: 'missing' };
        if (e.isVoided || e.businessDate !== istDate(new Date())) return { kind: 'locked' };
        return {
          kind: 'ready',
          initial: {
            bus: { id: e.busId, regNo: e.regNoSnapshot, busType: e.busTypeSnapshot },
            tickets: String(e.tickets),
            amount: paiseToInput(e.amountPaise),
          },
        };
      })
      .then((l) => {
        if (!cancelled) setLoaded(l);
      });
    return () => {
      cancelled = true;
    };
  }, [entries, id]);

  if (officer === null) return <Navigate to="/duty" replace />;
  if (!officer || loaded.kind === 'loading') return null;

  if (loaded.kind !== 'ready') {
    return (
      <main className="ds-root app-screen">
        <BackHeader title={t('entry.editTitle')} backTo={loaded.kind === 'locked' ? back : '/'} />
        <div className="app-column app-body">
          {loaded.kind === 'locked' ? (
            <div className="ds-banner ds-banner--neutral" role="status">
              <Icon name="lock" />
              <span>{t('entry.dayLocked')}</span>
            </div>
          ) : (
            <p className="ds-field__hint app-empty">{t('entry.notFound')}</p>
          )}
        </div>
      </main>
    );
  }

  async function save(v: EntryValues) {
    if (!officer) return;
    await entries.update(id, { busId: v.busId, tickets: v.tickets, amountPaise: v.amountPaise }, officer.id);
    syncScheduler.nudge();
    void navigate(back, { replace: true });
  }

  return (
    <EntryForm
      title={t('entry.editTitle')}
      officerName={officer.name}
      initial={loaded.initial}
      allowNext={false}
      backTo={back}
      onSubmit={save}
    />
  );
}
