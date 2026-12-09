import { t } from 'i18next';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useServices } from '@/app/services';
import { BackHeader } from '@/components/BackHeader';
import { Icon } from '@/components/Icon';
import { RegField } from '@/components/RegField';
import { RelistDialog } from '@/components/RelistDialog';
import { TypeTiles } from '@/components/TypeTiles';
import { istDate } from '@/core/businessDate';
import { dayMonthTime } from '@/core/display';
import { ValidationError } from '@/core/errors';
import { formatPaise, formatRupeesShort } from '@/core/money';
import { checkReg } from '@/core/regNo';
import type { Vehicle, VehicleType } from '@/db/schema';
import { createFeeRepo } from '@/repos/feeRepo';
import { NO_FEES, createPassRepo } from '@/repos/passRepo';
import { createVehicleRepo } from '@/repos/vehicleRepo';
import { useDutyOfficer } from '@/state/useDutyOfficer';
import { syncScheduler } from '@/sync/syncScheduler';

type Failure = 'noFees' | 'failed' | 'reg';

/** The vehicle is listed under another type: asked before saving, with what each answer charges. */
interface Relist {
  vehicle: Vehicle;
  next: boolean;
  listedFeePaise: number | null;
  chosenFeePaise: number | null;
}

/** What the last save charged: shown in the status here, or on the pass list after a plain Save. */
export interface SavedPass {
  type: string;
  feePaise: number;
}

/**
 * New pass: pick the type (its fee shows at once), type the registration, save. An unknown number
 * becomes a vehicle when the pass is saved; a listed vehicle of another type asks which type counts.
 * Saved on this device first; the background sync uploads it.
 */
export default function NewPassScreen() {
  const { db, duty } = useServices();
  const navigate = useNavigate();
  const passes = useMemo(() => createPassRepo(db), [db]);
  const vehicles = useMemo(() => createVehicleRepo(db), [db]);
  const fees = useMemo(() => createFeeRepo(db), [db]);
  const officer = useDutyOfficer(duty);

  const [types, setTypes] = useState<VehicleType[]>([]);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [feeFor, setFeeFor] = useState<{ typeId: string; feePaise: number | null } | null>(null);
  const [reg, setReg] = useState('');
  /** Set by leaving the field or by Save: the registration is checked and its problem shown. */
  const [touched, setTouched] = useState(false);
  const [useAnyway, setUseAnyway] = useState(false);
  /** A suggestion was tapped and the text not changed since: the list is closed. */
  const [picked, setPicked] = useState(false);
  const [suggestions, setSuggestions] = useState<{ q: string; rows: Vehicle[] } | null>(null);
  const [match, setMatch] = useState<{ key: string; vehicle: Vehicle | null } | null>(null);
  const [hasFees, setHasFees] = useState<boolean | undefined>(undefined);
  const [relist, setRelist] = useState<Relist | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // set synchronously: a second click before re-render must not save twice
  const alive = useRef(true);
  const [failed, setFailed] = useState<Failure | null>(null);
  const [saved, setSaved] = useState<SavedPass | null>(null);
  const [openedAt] = useState(() => new Date());
  const tiles = useRef<HTMLFieldSetElement>(null);

  const check = checkReg(reg);
  const key = check.key;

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
    fees
      .types()
      .catch((): VehicleType[] => [])
      .then((rows) => {
        if (live) setTypes(rows);
      });
    return () => {
      live = false;
    };
  }, [fees]);

  // Today's fee for the chosen type: what Save charges, unless the officer keeps another listed type
  // in the relist dialog (whose buttons show both fees, and the saved status shows what was charged).
  useEffect(() => {
    if (typeId === null) return;
    let live = true;
    fees
      .currentFee(typeId, istDate(new Date()))
      .catch(() => null)
      .then((feePaise) => {
        if (live) setFeeFor({ typeId, feePaise });
      });
    return () => {
      live = false;
    };
  }, [fees, typeId]);

  // Suggestions from 2 characters; newer searches win.
  useEffect(() => {
    if (key.length < 2) return;
    let live = true;
    vehicles
      .suggest(reg)
      .catch((): Vehicle[] => [])
      .then((rows) => {
        if (live) setSuggestions({ q: reg, rows });
      });
    return () => {
      live = false;
    };
  }, [vehicles, reg, key]);

  // The exact match (inactive vehicles count) decides the hint, not the suggestion list.
  useEffect(() => {
    if (key === '') return;
    let live = true;
    vehicles
      .findByKey(key)
      .catch(() => undefined)
      .then((v) => {
        if (live && v !== undefined) setMatch({ key, vehicle: v });
      });
    return () => {
      live = false;
    };
  }, [vehicles, key]);

  if (officer === undefined) return null;
  if (officer === null) return <Navigate to="/duty" replace />;

  const typeName = (id: string) => types.find((x) => x.id === id)?.name ?? '';
  const charge = typeId !== null && feeFor?.typeId === typeId ? feeFor : null;
  const noFees = hasFees === false || (charge !== null && charge.feePaise === null) || failed === 'noFees';
  const ready = typeId !== null && charge !== null && charge.feePaise !== null && hasFees !== false;
  const shownSuggestions = key.length >= 2 && !picked && suggestions?.q === reg ? suggestions.rows : [];
  const newVehicle = key !== '' && match?.key === key && match.vehicle === null;

  const formatBad = check.format === null && key !== '' && !useAnyway;
  const problem = !touched ? null : key === '' ? t('pass.errEmpty') : formatBad ? t('pass.errFormat') : failed === 'reg' ? t('pass.errReg') : null;

  function changeReg(v: string) {
    setReg(v);
    setPicked(false);
    setUseAnyway(false);
    setSaved(null);
    setFailed(null);
  }

  function pick(v: Vehicle) {
    setReg(v.regNo);
    setPicked(true);
    setUseAnyway(true); // already listed: no format check until the text is edited
    setSaved(null);
    setFailed(null);
  }

  /** Stores the pass (and the vehicle when new, or its new type). `leaving`: the guard stays held until the screen is gone. */
  async function store(vehicleTypeId: string, relistIt: boolean, next: boolean) {
    if (!officer) return;
    // After a plain Save the screen is left: the guard stays held until it unmounts, because the
    // navigation runs in a transition and the old form can still take a second tap meanwhile.
    let leaving = false;
    try {
      const { pass } = await passes.createWithVehicle({
        regNo: check.format ? check.canonical : key,
        vehicleTypeId,
        officerId: officer.id,
        relist: relistIt || undefined,
      });
      syncScheduler.nudge();
      const charged: SavedPass = { type: pass.vehicleTypeNameSnapshot, feePaise: pass.feePaise };
      if (next) {
        if (alive.current) {
          setRelist(null);
          setTypeId(null);
          setReg('');
          setTouched(false);
          setUseAnyway(false);
          setPicked(false);
          setSaved(charged);
          tiles.current?.querySelector<HTMLElement>('input')?.focus();
        }
      } else {
        leaving = true;
        setRelist(null);
        void navigate('/pass', { replace: true, state: { savedPass: charged } });
      }
    } catch (e) {
      if (alive.current) {
        setRelist(null);
        setFailed(e instanceof ValidationError ? (e.field === NO_FEES ? 'noFees' : e.field === 'regNo' ? 'reg' : 'failed') : 'failed');
        if (e instanceof ValidationError && e.field === 'regNo') setTouched(true);
      }
    } finally {
      if (!leaving) {
        inFlight.current = false;
        if (alive.current) setBusy(false);
      }
    }
  }

  async function submit(next: boolean) {
    if (inFlight.current || !ready || busy || relist || typeId === null) return;
    setTouched(true);
    if (key === '' || formatBad) return;
    inFlight.current = true;
    setBusy(true);
    setFailed(null);
    setSaved(null);
    let found: Vehicle | null;
    try {
      found = await vehicles.findByKey(key);
    } catch {
      inFlight.current = false;
      if (alive.current) {
        setBusy(false);
        setFailed('failed');
      }
      return;
    }
    if (found && found.vehicleTypeId !== typeId) {
      // Asked first: nothing is stored until the officer answers. Keep charges the listed type's fee.
      const listedFeePaise = await fees.currentFee(found.vehicleTypeId, istDate(new Date())).catch(() => null);
      inFlight.current = false;
      if (alive.current) {
        setBusy(false);
        setRelist({ vehicle: found, next, listedFeePaise, chosenFeePaise: charge?.feePaise ?? null });
      }
      return;
    }
    await store(typeId, false, next);
  }

  /** An answer in the dialog: one pass, whichever button, however often it is tapped. */
  async function answer(change: boolean) {
    if (inFlight.current || !relist || typeId === null) return;
    inFlight.current = true;
    setBusy(true);
    await store(change ? typeId : relist.vehicle.vehicleTypeId, change, relist.next);
  }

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

          <TypeTiles
            legend={t('pass.typeLabel')}
            options={types.filter((x) => x.isActive).map((x) => ({ id: x.id, name: x.name }))}
            value={typeId}
            onChange={(id) => {
              setTypeId(id);
              setSaved(null);
              setFailed(null);
            }}
            groupRef={tiles}
          />
          {typeId === null && (
            <p className="ds-field__hint" id="pass-type-hint" data-testid="pass-type-hint">
              {t('pass.chooseType')}
            </p>
          )}

          {charge && charge.feePaise !== null && (
            <div className="ds-card ds-card--detail">
              <div className="ds-stat" data-testid="pass-fee">
                <span className="ds-stat__label">{t('pass.feeLabel')}</span>
                <span className="ds-stat__value ds-stat__value--money">{formatPaise(charge.feePaise)}</span>
              </div>
            </div>
          )}

          <RegField
            value={reg}
            onChange={changeReg}
            onBlur={() => setTouched(true)}
            suggestions={shownSuggestions}
            typeNames={new Map(types.map((x) => [x.id, x.name]))}
            onPick={pick}
            error={problem}
            onUseAnyway={touched && formatBad ? () => setUseAnyway(true) : null}
            newVehicle={newVehicle}
          />

          {failed === 'failed' && (
            <p className="ds-field__error" role="alert">
              {t('pass.saveFailed')}
            </p>
          )}
          {saved && (
            <p className="ds-field__hint app-saved" role="status">
              <Icon name="check" size={16} strokeWidth={2.4} className="ds-glyph--ok" />
              {t('pass.savedPass', { type: saved.type, fee: formatRupeesShort(saved.feePaise) })}
            </p>
          )}
          <p className="ds-field__hint">{t('pass.helper')}</p>
        </div>

        <footer className="app-footer app-footer--add">
          <div className="app-column app-actions">
            <button
              type="button"
              className="ds-btn ds-btn--secondary"
              onClick={() => void submit(true)}
              disabled={!ready || busy}
              aria-describedby={typeId === null ? 'pass-type-hint' : undefined}
            >
              {t('pass.saveNext')}
            </button>
            <button
              type="submit"
              className="ds-btn ds-btn--primary"
              disabled={!ready || busy}
              aria-describedby={typeId === null ? 'pass-type-hint' : undefined}
            >
              {t('pass.save')}
            </button>
          </div>
        </footer>
      </form>

      {relist && typeId !== null && (
        <RelistDialog
          reg={relist.vehicle.regNo}
          listed={typeName(relist.vehicle.vehicleTypeId)}
          chosen={typeName(typeId)}
          listedFeePaise={relist.listedFeePaise}
          chosenFeePaise={relist.chosenFeePaise}
          busy={busy}
          onChange={() => void answer(true)}
          onKeep={() => void answer(false)}
          onCancel={() => {
            if (!inFlight.current) setRelist(null);
          }}
        />
      )}
    </main>
  );
}
