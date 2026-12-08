import { t } from 'i18next';
import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { createFeesApi, type FeeType } from '@/api/feesApi';
import { useServices } from '@/app/services';
import type { AdminPass } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { dayPath, useRefreshShifts } from './DayShell';
import { HistoryCard } from './HistoryCard';
import { LoadGate } from './LoadGate';
import { PassCorrectionForm } from './PassCorrectionForm';

/** The types a pass can be moved to: the active ones, and the pass's own even if it was deactivated since. */
const choices = (types: FeeType[], pass: AdminPass): FeeType[] => types.filter((ty) => ty.isActive || ty.id === pass.vehicleTypeId);

/** Correct or void one pass (reason required), with its history below. A voided pass is history only. */
export function PassEditor({ pass, date, onConflict }: { pass: AdminPass; date: string; onConflict: () => void }) {
  const repo = useAdminRepo();
  const { auth } = useServices();
  const navigate = useNavigate();
  const refreshShifts = useRefreshShifts();
  const api = useMemo(() => createFeesApi(auth.api), [auth.api]);
  const load = useCallback(() => api.list(), [api]);
  const { state, reload } = useAdminLoad(load);
  return (
    <>
      {pass.isVoided ? (
        <div className="ds-banner ds-banner--neutral" role="status">
          <span>{t('admin.pass.alreadyVoided')}</span>
        </div>
      ) : (
        <LoadGate state={state} onRetry={reload}>
          {(list) => (
            <PassCorrectionForm
              key={pass.id}
              pass={pass}
              types={choices(list.types, pass)}
              actions={{
                save: (changes, reason, updatedAt) => repo.editPass(pass.id, changes, reason, updatedAt),
                voidIt: (reason, updatedAt) => repo.voidPass(pass.id, reason, updatedAt),
                onDone: () => {
                  refreshShifts();
                  void navigate(dayPath('pass', date));
                },
                onConflict: () => {
                  refreshShifts();
                  onConflict();
                },
              }}
            />
          )}
        </LoadGate>
      )}
      <HistoryCard entryId={pass.id} kind="pass" />
    </>
  );
}
