import { t } from 'i18next';
import { useCallback, useMemo, useState } from 'react';
import { Navigate } from 'react-router';
import { createFeesApi, type CreatedType, type FeeHistoryRow, type FeeList, type FeeType } from '@/api/feesApi';
import { useServices } from '@/app/services';
import { NotifyProvider, useNotify } from '@/components/admin/Notify';
import { AdminPage } from '@/components/admin/AdminPage';
import { LoadGate } from '@/components/admin/LoadGate';
import { OfflineNotice } from '@/components/admin/OfflineNotice';
import { OfflineText } from '@/components/admin/offlineText';
import { useSave } from '@/components/admin/useSave';
import { BackHeader } from '@/components/BackHeader';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { COUNTER_HOME } from '@/config/features';
import { AddTypeForm } from '@/components/settings/AddTypeForm';
import { ChangeFeeForm } from '@/components/settings/ChangeFeeForm';
import { FeeTable } from '@/components/settings/FeeTable';
import { istDate } from '@/core/businessDate';
import type { BusStandDb } from '@/db/client';
import { useAdminLoad } from '@/state/useAdmin';
import { useDutyOfficer } from '@/state/useDutyOfficer';
import { useOnline } from '@/state/useOnline';
import { useSessionStore } from '@/state/session';
import { syncScheduler } from '@/sync/syncScheduler';

/** The counter's own copy of the fee list takes the change at once; the next pull replaces it. */
async function keepLocalCopy(db: BusStandDb, rows: { type?: FeeType; fee?: FeeHistoryRow }): Promise<void> {
  try {
    if (rows.type) await db.vehicleTypes.put({ id: rows.type.id, name: rows.type.name, sortOrder: rows.type.sortOrder, isActive: rows.type.isActive });
    if (rows.fee) await db.feeHistory.put({ ...rows.fee, createdAt: new Date(rows.fee.createdAt).toISOString() });
  } catch {
    // the copy is a convenience: the sync brings it anyway
  }
}

/** Fee list, fee changes and vehicle types for both roles. Online only: nothing here is queued. */
export default function SettingsScreen() {
  return (
    <NotifyProvider>
      {/* Officers use Settings too: its offline notices do not speak of the admin. */}
      <OfflineText.Provider value="settings.needsInternet">
        <Settings />
      </OfflineText.Provider>
    </NotifyProvider>
  );
}

function Settings() {
  const notify = useNotify();
  const role = useSessionStore((s) => s.state);
  const admin = role === 'admin';
  const { auth, db, duty } = useServices();
  const officer = useDutyOfficer(duty);
  const online = useOnline();
  const api = useMemo(() => createFeesApi(auth.api), [auth.api]);
  const load = useCallback(() => api.list(), [api]);
  const { state, reload, setData } = useAdminLoad(load);
  const today = istDate(new Date());
  const [changing, setChanging] = useState(false);
  const [adding, setAdding] = useState(false);
  const toggle = useSave();

  // A pull switched the officer off while Settings was open: pick again.
  if (!admin && officer === null) return <Navigate to="/duty" replace />;

  // The counter names the officer on duty on every change; the admin names none.
  const officerId = admin ? undefined : officer?.id;
  const blocked = !online || (!admin && !officerId);

  function merge(list: FeeList, patch: (l: FeeList) => FeeList): void {
    setData(patch(list));
  }

  function toggleActive(list: FeeList, type: FeeType) {
    toggle.save(
      () => api.setActive(type.id, !type.isActive, officerId),
      (saved) => {
        merge(list, (l) => ({ ...l, types: l.types.map((x) => (x.id === saved.id ? saved : x)) }));
        if (!admin) {
          void keepLocalCopy(db, { type: saved });
          syncScheduler.nudge();
        }
      },
      { notFound: t('settings.notFound'), validation: t('settings.rejected') },
    );
  }

  const body = (list: FeeList) => (
    <>
      <section className="ds-section" aria-label={t('settings.feesTitle')}>
        <div className="ds-section__head">
          <h2 className="ds-section__title">{t('settings.feesTitle')}</h2>
        </div>
        <FeeTable list={list} today={today} blocked={blocked || toggle.busy} onToggleActive={(ty) => toggleActive(list, ty)} />
        {toggle.error && (
          <p className="ds-field__error" role="alert">
            {toggle.error}
          </p>
        )}
        {toggle.gate.netFail && <OfflineNotice onRetry={toggle.retry} />}
      </section>

      <button type="button" className="ds-btn ds-btn--primary ds-btn--block" aria-haspopup="dialog" onClick={() => setChanging(true)}>
        {t('settings.changeFee')}
      </button>
      {changing && (
        <ChangeFeeForm
          api={api}
          types={list.types.filter((ty) => ty.isActive)}
          today={today}
          officerId={officerId}
          blocked={blocked}
          onCancel={() => setChanging(false)}
          onSaved={(row) => {
            merge(list, (l) => ({ ...l, history: [row, ...l.history] }));
            if (!admin) {
              void keepLocalCopy(db, { fee: row });
              syncScheduler.nudge();
            }
            setChanging(false);
            notify(t('settings.feeSaved'));
          }}
        />
      )}

      <button type="button" className="ds-btn ds-btn--secondary ds-btn--block" aria-haspopup="dialog" onClick={() => setAdding(true)}>
        {t('settings.addType')}
      </button>
      {adding && (
        <AddTypeForm
          api={api}
          officerId={officerId}
          blocked={blocked}
          onCancel={() => setAdding(false)}
          onSaved={(created: CreatedType) => {
            const { fee, ...type } = created;
            merge(list, (l) => ({ types: [...l.types, type], history: [fee, ...l.history] }));
            if (!admin) {
              void keepLocalCopy(db, { type, fee });
              syncScheduler.nudge();
            }
            setAdding(false);
            notify(t('settings.typeAdded'));
          }}
        />
      )}
    </>
  );

  const content = (
    <div className="ds-stack">
      {/* Outside the load gate: it works offline, and when the fee list cannot load. */}
      <section className="ds-section" aria-label={t('language.label')}>
        <div className="ds-section__head">
          <h2 className="ds-section__title">{t('language.label')}</h2>
        </div>
        {/* A change remounts the screen: not while a save here has yet to show its result. */}
        <LanguageSwitch disabled={toggle.busy} />
      </section>
      {/* One notice: when the load itself failed offline, the gate below shows it (with Retry). */}
      {!online && !(state.status === 'failed' && state.failure === 'offline') && <OfflineNotice />}
      <LoadGate state={state} onRetry={reload}>
        {body}
      </LoadGate>
    </div>
  );

  if (admin) {
    return (
      <AdminPage title={t('settings.title')} backTo="/admin" width="narrow">
        {content}
      </AdminPage>
    );
  }
  return (
    <main className="ds-root app-screen">
      <BackHeader title={t('settings.title')} backTo={COUNTER_HOME} />
      <div className="app-column app-body app-grow">{content}</div>
    </main>
  );
}
