import { t } from 'i18next';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { createFeesApi, type FeeType } from '@/api/feesApi';
import { useServices } from '@/app/services';
import { Dialog, DialogActions, useDialogBusy } from '@/components/Dialog';
import { TypeRadios } from '@/components/TypeRadios';
import { MAX_REG_NO } from '@/core/limits';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import type { AdminVehicle } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useRegFormat } from './useRegCheck';
import { LoadGate } from './LoadGate';
import { useNotify } from './Notify';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useSave } from './useSave';

function VehicleEditor({ vehicle, types, onSaved, onCancel }: { vehicle: AdminVehicle; types: FeeType[]; onSaved: (v: AdminVehicle) => void; onCancel: () => void }) {
  const repo = useAdminRepo();
  const [regNo, setRegNo] = useState(vehicle.regNo);
  const [typeId, setTypeId] = useState(vehicle.vehicleTypeId);
  const { gate, busy, error, save, retry } = useSave();
  useDialogBusy(busy);
  const id = useId();
  const formId = useId();

  const reg = regNo.trim();
  const invalid = reg.length === 0 || reg.length > MAX_REG_NO;
  const fmt = useRegFormat(regNo, vehicle.regNo);
  const changes: { regNo?: string; vehicleTypeId?: string } = {};
  if (fmt.edited && !invalid && fmt.value !== vehicle.regNo) changes.regNo = fmt.value;
  if (typeId !== vehicle.vehicleTypeId) changes.vehicleTypeId = typeId;

  function submit() {
    if (gate.blocked || busy) return;
    if (invalid || fmt.blocked) return;
    if (Object.keys(changes).length === 0) return onCancel();
    save(() => repo.updateVehicle(vehicle.id, changes), onSaved, {
      conflict: t('admin.manage.vehicleConflict'),
      validation: t('admin.manage.vehicleInvalid', { max: MAX_REG_NO }),
    });
  }

  return (
    <Dialog form title={t('admin.manage.editVehicleTitle', { reg: vehicle.regNo })} onCancel={onCancel}>
      <form
        id={formId}
        className="ds-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="ds-field">
          <label htmlFor={id} className="ds-label">
            {t('admin.manage.regLabel')}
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
          {fmt.warning}
        </div>
        <TypeRadios legend={t('admin.pass.typeLabel')} options={types.map((ty) => ({ id: ty.id, name: vehicleTypeLabel(ty.name) }))} value={typeId} onChange={setTypeId} />
        {gate.netFail && <OfflineNotice onRetry={retry} />}
        {gate.starting && <StartingNotice saving onRetry={retry} />}
        {(error || invalid) && (
          <p className="ds-field__error" role="alert">
            {error ?? t('admin.manage.vehicleInvalid', { max: MAX_REG_NO })}
          </p>
        )}
        <DialogActions>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel} disabled={busy}>
            {t('admin.manage.cancel')}
          </button>
          <button type="submit" form={formId} className="ds-btn ds-btn--primary" disabled={busy || gate.blocked || invalid || fmt.blocked}>
            {t('admin.manage.saveChanges')}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

/** Vehicles of the Vehicle Pass module, active or not: search by registration, change the type or the registration. Separate from Buses. */
export function VehiclesTab() {
  const repo = useAdminRepo();
  const { auth } = useServices();
  const api = useMemo(() => createFeesApi(auth.api), [auth.api]);
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const loadVehicles = useCallback(() => repo.vehicles(search), [repo, search]);
  const loadTypes = useCallback(() => api.list(), [api]);
  const vehicles = useAdminLoad(loadVehicles);
  const types = useAdminLoad(loadTypes);
  const notify = useNotify();
  const [editing, setEditing] = useState<string | null>(null);
  const searchId = useId();

  return (
    <>
      <div className="ds-field">
        <label htmlFor={searchId} className="ds-label">
          {t('admin.manage.vehicleSearch')}
        </label>
        <input
          id={searchId}
          className="ds-input"
          type="search"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </div>
      <LoadGate state={vehicles.state} onRetry={vehicles.reload}>
        {(list) => (
          <LoadGate state={types.state} onRetry={types.reload}>
            {(fees) =>
              list.length === 0 ? (
                <div className="ds-empty">
                  <p className="ds-empty__body">{t('admin.manage.noVehicles')}</p>
                </div>
              ) : (
                <ul className="ds-list app-plain">
                  {list.map((v) => (
                    <li key={v.id} className="app-item">
                      <div className="ds-row">
                        <span className="ds-row__main">
                          <span className="ds-row__title">{v.regNo}</span>
                          <span className="ds-row__meta">
                            {t('admin.manage.busLine', {
                              type: vehicleTypeLabel(fees.types.find((ty) => ty.id === v.vehicleTypeId)?.name ?? ''),
                              status: t(v.isActive ? 'admin.manage.active' : 'admin.manage.deactivated'),
                            })}
                          </span>
                        </span>
                        <span className="ds-row__actions">
                          <button
                            type="button"
                            className="ds-btn ds-btn--secondary ds-btn--sm"
                            aria-haspopup="dialog"
                            aria-label={t('admin.manage.editLabel', { reg: v.regNo })}
                            onClick={() => setEditing(v.id)}
                          >
                            {t('admin.manage.edit')}
                          </button>
                        </span>
                      </div>
                      {editing === v.id && (
                        <VehicleEditor
                          vehicle={v}
                          types={fees.types.filter((ty) => ty.isActive || ty.id === v.vehicleTypeId)}
                          onCancel={() => setEditing(null)}
                          onSaved={(saved) => {
                            vehicles.setData(list.map((x) => (x.id === saved.id ? saved : x)));
                            setEditing(null);
                            notify(t('admin.saved.vehicle'));
                          }}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              )
            }
          </LoadGate>
        )}
      </LoadGate>
    </>
  );
}
