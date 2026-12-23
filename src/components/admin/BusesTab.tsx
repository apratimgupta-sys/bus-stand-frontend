import { t } from 'i18next';
import { useCallback, useId, useRef, useState } from 'react';
import { Dialog, DialogActions, useDialogBusy } from '@/components/Dialog';
import { BusType } from '@/core/busType';
import { busTypeLabel } from '@/core/display';
import { MAX_REG_NO } from '@/core/limits';
import type { AdminBus } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { failureText } from './failureText';
import { LoadGate } from './LoadGate';
import { useNotify } from './Notify';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useWriteGate } from './useWriteGate';

function BusEditor({ bus, onSaved, onCancel }: { bus: AdminBus; onSaved: (b: AdminBus) => void; onCancel: () => void }) {
  const repo = useAdminRepo();
  const [regNo, setRegNo] = useState(bus.regNo);
  const [busType, setBusType] = useState(bus.busType);
  const [isActive, setIsActive] = useState(bus.isActive);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const gate = useWriteGate();
  const inFlight = useRef(false);
  useDialogBusy(busy);
  const id = useId();
  const formId = useId();

  async function save() {
    if (inFlight.current) return;
    const reg = regNo.trim();
    if (reg === '' || reg.length > MAX_REG_NO) return setError(t('admin.manage.busInvalid', { max: MAX_REG_NO }));
    const changes: { regNo?: string; busType?: number; isActive?: boolean } = {};
    if (reg !== bus.regNo) changes.regNo = reg;
    if (busType !== bus.busType) changes.busType = busType;
    if (isActive !== bus.isActive) changes.isActive = isActive;
    if (Object.keys(changes).length === 0) return onCancel();
    inFlight.current = true;
    setBusy(true);
    setError(null);
    gate.clear();
    const r = await repo.updateBus(bus.id, changes);
    inFlight.current = false;
    setBusy(false);
    if (r.ok) onSaved(r.value);
    else if (r.failure === 'offline') gate.setNetFail(true);
    else if (r.failure === 'starting') gate.setStarting(true);
    else setError(failureText(r.failure, { conflict: t('admin.manage.busConflict'), validation: t('admin.manage.busInvalid', { max: MAX_REG_NO }) }));
  }

  const types = [BusType.Interstate, BusType.Intrastate];
  return (
    <Dialog form title={t('admin.manage.editBusTitle', { reg: bus.regNo })} onCancel={onCancel}>
      <form
        id={formId}
        className="ds-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!gate.blocked) void save();
        }}
      >
        <div className="ds-field">
          <label htmlFor={id} className="ds-label">
            {t('admin.manage.busRegLabel')}
          </label>
          <input
            id={id}
            className="ds-input"
            type="text"
            value={regNo}
            onChange={(e) => setRegNo(e.target.value)}
            maxLength={MAX_REG_NO}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
          />
        </div>
        <fieldset className="app-radios">
          <legend className="ds-label">{t('admin.manage.typeLabel')}</legend>
          {types.map((ty) => (
            <label key={ty} className={busType === ty ? 'app-radio app-radio--on' : 'app-radio'}>
              <input type="radio" name={`${id}-type`} checked={busType === ty} onChange={() => setBusType(ty)} />
              <span className="app-radio__label">{busTypeLabel(ty)}</span>
            </label>
          ))}
        </fieldset>
        <label className="app-switch">
          <span className="ds-label">{t('admin.manage.activeLabel')}</span>
          <input type="checkbox" role="switch" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
        </label>
        {gate.netFail && <OfflineNotice onRetry={() => void save()} />}
        {gate.starting && <StartingNotice saving onRetry={() => void save()} />}
        {error && (
          <p className="ds-field__error" role="alert">
            {error}
          </p>
        )}
        <DialogActions>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel} disabled={busy}>
            {t('admin.manage.cancel')}
          </button>
          <button type="submit" form={formId} className="ds-btn ds-btn--primary" disabled={busy || gate.blocked}>
            {t('admin.manage.saveChanges')}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Every bus with Edit: registration, route type, active. */
export function BusesTab() {
  const repo = useAdminRepo();
  const load = useCallback(() => repo.buses(), [repo]);
  const { state, reload, setData } = useAdminLoad(load);
  const notify = useNotify();
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <LoadGate state={state} onRetry={reload}>
      {(buses) =>
        buses.length === 0 ? (
          <div className="ds-empty">
            <p className="ds-empty__body">{t('admin.manage.noBuses')}</p>
          </div>
        ) : (
          <ul className="ds-list app-plain">
            {buses.map((b) => (
              <li key={b.id} className="app-item">
                <div className="ds-row">
                  <span className="ds-row__main">
                    <span className="ds-row__title">{b.regNo}</span>
                    <span className="ds-row__meta">
                      {t('admin.manage.busLine', { type: busTypeLabel(b.busType), status: t(b.isActive ? 'admin.manage.active' : 'admin.manage.deactivated') })}
                    </span>
                  </span>
                  <span className="ds-row__actions">
                    <button
                      type="button"
                      className="ds-btn ds-btn--secondary ds-btn--sm"
                      aria-haspopup="dialog"
                      aria-label={t('admin.manage.editLabel', { reg: b.regNo })}
                      onClick={() => setEditing(b.id)}
                    >
                      {t('admin.manage.edit')}
                    </button>
                  </span>
                </div>
                {editing === b.id && (
                  <BusEditor
                    bus={b}
                    onCancel={() => setEditing(null)}
                    onSaved={(saved) => {
                      setData(buses.map((x) => (x.id === saved.id ? saved : x)));
                      setEditing(null);
                      notify(t('admin.saved.bus'));
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        )
      }
    </LoadGate>
  );
}
