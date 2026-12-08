import { t } from 'i18next';
import { useCallback, useId, useMemo, useState } from 'react';
import { createFeesApi, type FeeType } from '@/api/feesApi';
import { useServices } from '@/app/services';
import { TypeRadios } from '@/components/TypeRadios';
import { istDate } from '@/core/businessDate';
import { MAX_REG_NO } from '@/core/limits';
import type { SeenVehicle } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { LoadGate } from './LoadGate';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useSave } from './useSave';

function VehicleEditor({
  vehicle,
  types,
  onSaved,
  onCancel,
}: {
  vehicle: SeenVehicle;
  types: FeeType[];
  onSaved: (v: SeenVehicle) => void;
  onCancel: () => void;
}) {
  const repo = useAdminRepo();
  const [regNo, setRegNo] = useState(vehicle.regNo);
  const [typeId, setTypeId] = useState(vehicle.vehicleTypeId);
  const { gate, busy, error, save, retry } = useSave();
  const id = useId();

  const reg = regNo.trim();
  const invalid = reg.length === 0 || reg.length > MAX_REG_NO;
  const changes: { regNo?: string; vehicleTypeId?: string } = {};
  if (reg !== vehicle.regNo) changes.regNo = reg;
  if (typeId !== vehicle.vehicleTypeId) changes.vehicleTypeId = typeId;

  function submit() {
    if (gate.blocked || busy) return;
    if (invalid) return;
    if (Object.keys(changes).length === 0) return onCancel();
    save(
      () => repo.updateVehicle(vehicle.id, changes),
      (saved) => onSaved({ ...vehicle, regNo: saved.regNo, vehicleTypeId: saved.vehicleTypeId, vehicleTypeName: types.find((ty) => ty.id === saved.vehicleTypeId)?.name ?? vehicle.vehicleTypeName }),
      { conflict: t('admin.manage.vehicleConflict'), validation: t('admin.manage.vehicleInvalid', { max: MAX_REG_NO }) },
    );
  }

  return (
    <form
      className="app-editor app-stack"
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
      </div>
      <TypeRadios legend={t('admin.pass.typeLabel')} options={types.map((ty) => ({ id: ty.id, name: ty.name }))} value={typeId} onChange={setTypeId} />
      {gate.netFail && <OfflineNotice onRetry={retry} />}
      {gate.starting && <StartingNotice saving onRetry={retry} />}
      {(error || invalid) && (
        <p className="ds-field__error" role="alert">
          {error ?? t('admin.manage.vehicleInvalid', { max: MAX_REG_NO })}
        </p>
      )}
      <div className="app-editor__actions">
        <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={onCancel}>
          {t('admin.manage.cancel')}
        </button>
        <button type="submit" className="ds-btn ds-btn--primary ds-btn--sm" disabled={busy || gate.blocked || invalid}>
          {t('admin.manage.saveChanges')}
        </button>
      </div>
    </form>
  );
}

/** Vehicles of the Vehicle Pass module: change the type or the registration. Separate from Buses. */
export function VehiclesTab() {
  const repo = useAdminRepo();
  const { auth } = useServices();
  const api = useMemo(() => createFeesApi(auth.api), [auth.api]);
  const today = istDate(new Date());
  const loadVehicles = useCallback(() => repo.recentVehicles(today), [repo, today]);
  const loadTypes = useCallback(() => api.list(), [api]);
  const vehicles = useAdminLoad(loadVehicles);
  const types = useAdminLoad(loadTypes);
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <LoadGate state={vehicles.state} onRetry={vehicles.reload}>
      {(list) => (
        <LoadGate state={types.state} onRetry={types.reload}>
          {(fees) =>
            list.length === 0 ? (
              <p className="ds-field__hint app-empty">{t('admin.manage.noVehicles')}</p>
            ) : (
              <>
                <p className="ds-field__hint">{t('admin.manage.vehiclesHint')}</p>
                <ul className="ds-list app-plain">
                  {list.map((v) => (
                    <li key={v.id} className="app-item">
                      <div className="ds-row">
                        <span className="ds-row__main">
                          <span className="ds-row__title">{v.regNo}</span>
                          <span className="ds-row__meta">{t('admin.manage.vehicleLine', { type: v.vehicleTypeName })}</span>
                        </span>
                        <button
                          type="button"
                          className="ds-btn ds-btn--secondary ds-btn--sm"
                          aria-expanded={editing === v.id}
                          aria-label={`${t('admin.manage.edit')} ${v.regNo}`}
                          onClick={() => setEditing(editing === v.id ? null : v.id)}
                        >
                          {t('admin.manage.edit')}
                        </button>
                      </div>
                      {editing === v.id && (
                        <VehicleEditor
                          vehicle={v}
                          types={fees.types.filter((ty) => ty.isActive || ty.id === v.vehicleTypeId)}
                          onCancel={() => setEditing(null)}
                          onSaved={(saved) => {
                            vehicles.setData(list.map((x) => (x.id === saved.id ? saved : x)));
                            setEditing(null);
                          }}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )
          }
        </LoadGate>
      )}
    </LoadGate>
  );
}
