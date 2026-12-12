import { t } from 'i18next';
import { regLabel } from '@/components/regLabel';
import { useCallback, useMemo } from 'react';
import { dayMonthTime } from '@/core/display';
import { createFeesApi, type FeeType } from '@/api/feesApi';
import { useServices } from '@/app/services';
import { Dialog, DialogActions } from '@/components/Dialog';
import type { AdminPass } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { useRefreshShifts } from './DayShell';
import { HistoryCard } from './HistoryCard';
import { LoadGate } from './LoadGate';
import { useNotify } from './Notify';
import { PassCorrectionForm } from './PassCorrectionForm';

/** The types a pass can be moved to: the active ones, and the pass's own even if it was deactivated since. */
const choices = (types: FeeType[], pass: AdminPass): FeeType[] => types.filter((ty) => ty.isActive || ty.id === pass.vehicleTypeId);

/**
 * Correct or void one pass (reason required), in a dialog over the day's list, with its history below the form.
 * A voided pass is history only. A save closes the dialog, loads the list and the shift summary again, and confirms.
 */
export function PassEditor({ pass, onClose, onChanged, onConflict }: { pass: AdminPass; onClose: () => void; onChanged: () => void; onConflict: () => void }) {
  const repo = useAdminRepo();
  const { auth } = useServices();
  const refreshShifts = useRefreshShifts();
  const notify = useNotify();
  const api = useMemo(() => createFeesApi(auth.api), [auth.api]);
  const load = useCallback(() => api.list(), [api]);
  const { state, reload } = useAdminLoad(load);
  const footer = (text: string) => (
    <DialogActions>
      <button type="button" className="ds-btn ds-btn--secondary" onClick={onClose}>
        {text}
      </button>
    </DialogActions>
  );
  return (
    <Dialog form wide title={t('admin.pass.dialogTitle', { reg: regLabel(pass.regNoSnapshot) })} onCancel={onClose}>
      <div className="ds-stack">
        <p className="ds-field__hint">{t('admin.pass.subLine', { when: dayMonthTime(new Date(pass.deviceCreatedAt)), officer: pass.officerNameSnapshot })}</p>
        {pass.isVoided ? (
          <>
            <div className="ds-banner ds-banner--neutral" role="status">
              <span>{t('admin.pass.alreadyVoided')}</span>
            </div>
            {footer(t('admin.back'))}
          </>
        ) : (
          <>
            {state.status !== 'ready' && footer(t('admin.pass.cancel'))}
            <LoadGate state={state} onRetry={reload}>
              {(list) => (
                <PassCorrectionForm
                  key={pass.id}
                  pass={pass}
                  types={choices(list.types, pass)}
                  actions={{
                    save: (changes, reason, updatedAt) => repo.editPass(pass.id, changes, reason, updatedAt),
                    voidIt: (reason, updatedAt) => repo.voidPass(pass.id, reason, updatedAt),
                    onDone: (what) => {
                      refreshShifts();
                      onChanged();
                      notify(t(what === 'saved' ? 'admin.saved.pass' : 'admin.saved.passVoided'));
                      onClose();
                    },
                    onConflict: () => {
                      refreshShifts();
                      onConflict();
                    },
                    onCancel: onClose,
                  }}
                />
              )}
            </LoadGate>
          </>
        )}
        <HistoryCard entryId={pass.id} kind="pass" />
      </div>
    </Dialog>
  );
}
