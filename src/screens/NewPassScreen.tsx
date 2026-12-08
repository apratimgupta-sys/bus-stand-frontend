import { t } from 'i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useServices } from '@/app/services';
import { AddVehicleSheet } from '@/components/AddVehicleSheet';
import { BackHeader } from '@/components/BackHeader';
import { Icon } from '@/components/Icon';
import { VehicleSearchField } from '@/components/VehicleSearchField';
import { istDate } from '@/core/businessDate';
import { dayMonthTime } from '@/core/display';
import { regKey } from '@/core/keys';
import { formatPaise } from '@/core/money';
import type { Vehicle } from '@/db/schema';
import { createFeeRepo } from '@/repos/feeRepo';
import { NO_FEES, createPassRepo } from '@/repos/passRepo';
import { ValidationError } from '@/core/errors';
import { useDutyOfficer } from '@/state/useDutyOfficer';
import { syncScheduler } from '@/sync/syncScheduler';

interface Charge {
  typeName: string;
  /** Null when the fee list has no fee for the type today. */
  feePaise: number | null;
}

type Failure = 'noFees' | 'failed';

/**
 * New pass: pick the vehicle (or add it with a type), see its type and the fee read-only, save.
 * Saved on this device first; the background sync uploads it.
 */
export default function NewPassScreen() {
  const { db, duty } = useServices();
  const navigate = useNavigate();
  const passes = useMemo(() => createPassRepo(db), [db]);
  const fees = useMemo(() => createFeeRepo(db), [db]);
  const officer = useDutyOfficer(duty);

  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [query, setQuery] = useState('');
  /** The officer changed the registration after a vehicle was chosen; the choice was dropped. */
  const [unpicked, setUnpicked] = useState(false);
  const [chargeFor, setChargeFor] = useState<(Charge & { vehicleId: string }) | null>(null);
  const charge = vehicle && chargeFor?.vehicleId === vehicle.id ? chargeFor : null;
  const [hasFees, setHasFees] = useState<boolean | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // set synchronously: a second click before re-render must not save twice
  const alive = useRef(true);
  const [failed, setFailed] = useState<Failure | null>(null);
  const [saved, setSaved] = useState(false);
  const [openedAt] = useState(() => new Date());
  /** The typed text the Add vehicle sheet opened with, or null while it is closed. */
  const [adding, setAdding] = useState<string | null>(null);
  const regInput = useRef<HTMLInputElement>(null);

  // StrictMode runs effect, cleanup, effect: the body must set the flag back to true.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    fees
      .hasFees()
      .catch(() => undefined)
      .then((v) => {
        if (live) setHasFees(v);
      });
    return () => {
      live = false;
    };
  }, [fees]);

  // The type and fee shown are the ones Save will charge: today's fee for the vehicle's type.
  useEffect(() => {
    if (!vehicle) return;
    let live = true;
    (async () => {
      const type = (await fees.types()).find((x) => x.id === vehicle.vehicleTypeId);
      const feePaise = await fees.currentFee(vehicle.vehicleTypeId, istDate(new Date()));
      if (live) setChargeFor({ vehicleId: vehicle.id, typeName: type?.name ?? '', feePaise });
    })().catch(() => {
      if (live) setChargeFor({ vehicleId: vehicle.id, typeName: '', feePaise: null });
    });
    return () => {
      live = false;
    };
  }, [fees, vehicle]);

  if (officer === undefined) return null;
  if (officer === null) return <Navigate to="/duty" replace />;

  // The chosen vehicle must stay the one on screen: typing another registration drops it.
  function changeQuery(q: string) {
    setQuery(q);
    setSaved(false);
    if (vehicle && regKey(q) !== regKey(vehicle.regNo)) {
      setVehicle(null);
      setUnpicked(true);
    }
  }

  function select(v: Vehicle) {
    setVehicle(v);
    setUnpicked(false);
    setSaved(false);
    setFailed(null);
  }

  const noFees = hasFees === false || (vehicle !== null && charge !== null && charge.feePaise === null) || failed === 'noFees';
  const ready = vehicle !== null && charge !== null && charge.feePaise !== null && hasFees !== false;

  async function submit(next: boolean) {
    if (inFlight.current || !ready || busy || !vehicle || !officer) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(false);
    // After a plain Save the screen is left: the guard stays held until it unmounts, because the
    // navigation runs in a transition and the old form can still take a second tap meanwhile.
    let leaving = false;
    try {
      await passes.create({ vehicleId: vehicle.id, officerId: officer.id });
      syncScheduler.nudge();
      if (next) {
        if (alive.current) {
          setVehicle(null);
          setQuery('');
          setUnpicked(false);
          setSaved(true);
          regInput.current?.focus();
        }
      } else {
        leaving = true;
        void navigate('/pass', { replace: true });
      }
    } catch (e) {
      if (alive.current) setFailed(e instanceof ValidationError && e.field === NO_FEES ? 'noFees' : 'failed');
    } finally {
      if (!leaving) {
        inFlight.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }

  // A vehicle from the Add vehicle sheet (new, or the existing one with the same key) comes back selected.
  const picked = (v: Vehicle, isNew: boolean) => {
    if (isNew) syncScheduler.nudge();
    setAdding(null);
    setQuery(v.regNo);
    select(v);
  };

  return (
    <main className="ds-root app-screen">
      <BackHeader title={t('pass.newTitle')} sub={t('entry.subLine', { officer: officer.name, when: dayMonthTime(openedAt) })} backTo="/pass" />

      <form
        className="app-formbody"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit(false);
        }}
      >
        <div className="app-column app-body app-grow">
          {noFees && (
            <div className="ds-banner ds-banner--info" role="alert">
              <Icon name="clock" />
              <span>
                <span className="ds-banner__title">{t('pass.syncFees')}</span>
                {t('pass.syncFeesHelp')}
              </span>
            </div>
          )}
          <VehicleSearchField
            query={query}
            onQueryChange={changeQuery}
            selectedId={vehicle?.id ?? null}
            onSelect={select}
            onAddVehicle={setAdding}
            inputRef={regInput}
          />
          {unpicked && !vehicle && (
            <p className="ds-field__error" role="alert">
              {t('pass.pickVehicle')}
            </p>
          )}

          {vehicle && charge && (
            <div className="ds-card ds-card--detail">
              <div className="ds-fields-2">
                <div className="ds-stat" data-testid="pass-type">
                  <span className="ds-stat__label">
                    {t('pass.typeLabel')}
                  </span>
                  <span className="ds-stat__value">{charge.typeName}</span>
                </div>
                <div className="ds-stat" data-testid="pass-fee">
                  <span className="ds-stat__label">{t('pass.feeLabel')}</span>
                  <span className="ds-stat__value ds-stat__value--money">{charge.feePaise === null ? '–' : formatPaise(charge.feePaise)}</span>
                </div>
              </div>
            </div>
          )}

          {failed === 'failed' && (
            <p className="ds-field__error" role="alert">
              {t('pass.saveFailed')}
            </p>
          )}
          {saved && (
            <p className="ds-field__hint app-saved" role="status">
              <Icon name="check" size={16} strokeWidth={2.4} className="ds-glyph--ok" />
              {t('pass.savedNext')}
            </p>
          )}
          <p className="ds-field__hint">{t('pass.helper')}</p>
        </div>

        <footer className="app-footer app-footer--add">
          <div className="app-column app-actions">
            <button type="button" className="ds-btn ds-btn--secondary" onClick={() => void submit(true)} disabled={!ready || busy}>
              {t('pass.saveNext')}
            </button>
            <button type="submit" className="ds-btn ds-btn--primary" disabled={!ready || busy}>
              {t('pass.save')}
            </button>
          </div>
        </footer>
      </form>

      {adding !== null && (
        <AddVehicleSheet initialReg={adding} onAdded={(v) => picked(v, true)} onUseExisting={(v) => picked(v, false)} onCancel={() => setAdding(null)} />
      )}
    </main>
  );
}
