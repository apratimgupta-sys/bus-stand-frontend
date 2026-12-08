import { t } from 'i18next';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useServices } from '@/app/services';
import { istDate } from '@/core/businessDate';
import { regKey } from '@/core/keys';
import { MAX_REG_NO } from '@/core/limits';
import { formatPaise } from '@/core/money';
import type { Vehicle, VehicleType } from '@/db/schema';
import { createFeeRepo } from '@/repos/feeRepo';
import { createVehicleRepo } from '@/repos/vehicleRepo';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

interface TypeOption {
  type: VehicleType;
  feePaise: number | null;
}

/**
 * Add a vehicle once with its type (the fee comes from the type), or notice it is already in the list
 * and use that one. A sheet from the bottom on a phone, centred from 960px.
 */
export function AddVehicleSheet({
  initialReg,
  onAdded,
  onUseExisting,
  onCancel,
}: {
  initialReg: string;
  onAdded: (vehicle: Vehicle) => void;
  onUseExisting: (vehicle: Vehicle) => void;
  onCancel: () => void;
}) {
  const { db } = useServices();
  const vehicles = useMemo(() => createVehicleRepo(db), [db]);
  const fees = useMemo(() => createFeeRepo(db), [db]);
  const [reg, setReg] = useState(initialReg);
  const [options, setOptions] = useState<TypeOption[]>([]);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [existing, setExisting] = useState<Vehicle | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // set synchronously: a second tap before re-render must not add twice
  const [error, setError] = useState<string | null>(null);
  const ids = { reg: useId(), error: useId(), preview: useId() };

  const key = regKey(reg);

  // Active types with their fee today, in the fee list's order.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const today = istDate(new Date());
      const types = (await fees.types()).filter((x) => x.isActive);
      const rows = await Promise.all(types.map(async (type) => ({ type, feePaise: await fees.currentFee(type.id, today) })));
      if (!cancelled) setOptions(rows);
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [fees]);

  useEffect(() => {
    let cancelled = false;
    vehicles
      .findByReg(reg)
      .catch((): Vehicle | null => null)
      .then((v) => {
        if (!cancelled) setExisting(v);
      });
    return () => {
      cancelled = true;
    };
  }, [vehicles, reg]);

  const canAdd = key.length > 0 && typeId !== null && !existing && !busy;

  async function add() {
    if (inFlight.current || !canAdd || typeId === null) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      onAdded(await vehicles.add({ regNo: reg, vehicleTypeId: typeId })); // the sheet closes, so stay in flight
    } catch {
      inFlight.current = false;
      setError(reg.trim().length > MAX_REG_NO ? t('pass.errReg') : t('pass.errGeneric'));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={t('pass.addTitle')}
      onCancel={onCancel}
      actions={
        <>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel}>
            {t('pass.cancel')}
          </button>
          <button type="button" className="ds-btn ds-btn--primary" onClick={() => void add()} disabled={!canAdd}>
            {t('pass.add')}
          </button>
        </>
      }
    >
      <form
        className="app-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <p className="app-dialog-lede">{t('pass.addHelper')}</p>

        <div className="ds-field">
          <label htmlFor={ids.reg} className="ds-label">
            {t('pass.addRegLabel')}
          </label>
          <input
            id={ids.reg}
            className="ds-input"
            type="text"
            value={reg}
            onChange={(e) => {
              setReg(e.target.value);
              setError(null);
            }}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            aria-describedby={key.length > 0 ? ids.preview : undefined}
          />
          {key.length > 0 && (
            <p id={ids.preview} className="ds-field__hint">
              {t('pass.addPreview', { key })}
            </p>
          )}
        </div>

        {existing && (
          <div className="ds-banner ds-banner--warn" role="status">
            <Icon name="alert-circle" />
            <span>
              {t('pass.duplicate', { reg: existing.regNo })}{' '}
              <button type="button" className="app-linkbtn" onClick={() => onUseExisting(existing)}>
                {t('pass.useThat')}
              </button>
            </span>
          </div>
        )}

        <fieldset className="app-radios">
          <legend className="ds-label">{t('pass.addTypeLabel')}</legend>
          {options.map(({ type, feePaise }) => {
            const labelId = `${ids.reg}-${type.id}-l`;
            const subId = `${ids.reg}-${type.id}-s`;
            return (
              <label key={type.id} className={typeId === type.id ? 'app-radio app-radio--on' : 'app-radio'}>
                <input
                  type="radio"
                  name={`${ids.reg}-type`}
                  checked={typeId === type.id}
                  onChange={() => setTypeId(type.id)}
                  aria-labelledby={labelId}
                  aria-describedby={feePaise === null ? undefined : subId}
                />
                <span className="app-radio__text">
                  <span id={labelId} className="app-radio__label">
                    {type.name}
                  </span>
                  {feePaise !== null && (
                    <span id={subId} className="app-radio__sub">
                      {formatPaise(feePaise)}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
          {options.length === 0 && <p className="ds-field__hint">{t('pass.syncFees')}</p>}
        </fieldset>

        {error && (
          <p id={ids.error} className="ds-field__error" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
