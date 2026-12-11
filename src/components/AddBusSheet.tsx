import { t } from 'i18next';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useServices } from '@/app/services';
import { BusType } from '@/core/busType';
import { regKey } from '@/core/keys';
import { MAX_REG_NO } from '@/core/limits';
import type { Bus } from '@/db/schema';
import { createBusRepo } from '@/repos/busRepo';
import { Dialog } from './Dialog';
import { Icon } from './Icon';

/**
 * Add a bus once, or notice it is already in the list and use that one. A sheet from the bottom on a
 * phone, centred from 960px (the Dialog design).
 */
export function AddBusSheet({
  initialReg,
  onAdded,
  onUseExisting,
  onCancel,
}: {
  initialReg: string;
  onAdded: (bus: Bus) => void;
  onUseExisting: (bus: Bus) => void;
  onCancel: () => void;
}) {
  const { db } = useServices();
  const buses = useMemo(() => createBusRepo(db), [db]);
  const [reg, setReg] = useState(initialReg);
  const [type, setType] = useState<BusType | null>(null);
  const [existing, setExisting] = useState<Bus | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false); // set synchronously: a second tap before re-render must not add twice
  const [error, setError] = useState<string | null>(null);
  const ids = { reg: useId(), error: useId(), preview: useId() };

  const key = regKey(reg);

  useEffect(() => {
    let cancelled = false;
    buses
      .findByReg(reg)
      .catch((): Bus | null => null)
      .then((b) => {
        if (!cancelled) setExisting(b);
      });
    return () => {
      cancelled = true;
    };
  }, [buses, reg]);

  const canAdd = key.length > 0 && type !== null && !existing && !busy;

  async function add() {
    if (inFlight.current || !canAdd || type === null) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    try {
      onAdded(await buses.add(key, type)); // saved as the preview says; the sheet closes, so stay in flight
    } catch {
      inFlight.current = false;
      setError(reg.trim().length > MAX_REG_NO ? t('bus.errReg') : t('bus.errGeneric'));
      setBusy(false);
    }
  }

  const options = [
    { type: BusType.Interstate, label: t('bus.interstate'), sub: t('bus.interstateSub') },
    { type: BusType.Intrastate, label: t('bus.intrastate'), sub: t('bus.intrastateSub') },
  ];

  return (
    <Dialog
      title={t('bus.title')}
      onCancel={onCancel}
      actions={
        <>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel}>
            {t('bus.cancel')}
          </button>
          <button type="button" className="ds-btn ds-btn--primary" onClick={() => void add()} disabled={!canAdd}>
            {t('bus.add')}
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
        <p className="app-dialog-lede">{t('bus.helper')}</p>

        <div className="ds-field">
          <label htmlFor={ids.reg} className="ds-label">
            {t('bus.regLabel')}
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
              {t('bus.preview', { key })}
            </p>
          )}
        </div>

        {existing && (
          <div className="ds-banner ds-banner--warn" role="status">
            <Icon name="alert-circle" />
            <span>
              {t('bus.duplicate', { reg: existing.regNo })}{' '}
              <button type="button" className="ds-btn ds-btn--text" onClick={() => onUseExisting(existing)}>
                {t('bus.useThat')}
              </button>
            </span>
          </div>
        )}

        <fieldset className="app-radios">
          <legend className="ds-label">{t('bus.typeLabel')}</legend>
          {options.map((o) => {
            const labelId = `${ids.reg}-${o.type}-l`;
            const subId = `${ids.reg}-${o.type}-s`;
            return (
              <label key={o.type} className={type === o.type ? 'app-radio app-radio--on' : 'app-radio'}>
                <input
                  type="radio"
                  name={`${ids.reg}-type`}
                  checked={type === o.type}
                  onChange={() => setType(o.type)}
                  aria-labelledby={labelId}
                  aria-describedby={subId}
                />
                <span className="app-radio__text">
                  <span id={labelId} className="app-radio__label">
                    {o.label}
                  </span>
                  <span id={subId} className="app-radio__sub">
                    {o.sub}
                  </span>
                </span>
              </label>
            );
          })}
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
