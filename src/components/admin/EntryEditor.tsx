import { t } from 'i18next';
import { Dialog, DialogActions } from '@/components/Dialog';
import { dayMonthTime } from '@/core/display';
import type { AdminEntry } from '@/repos/adminRepo';
import { useAdminRepo } from '@/state/useAdmin';
import { CorrectionForm } from './CorrectionForm';
import { useRefreshShifts } from './DayShell';
import { HistoryCard } from './HistoryCard';
import { useNotify } from './Notify';

/**
 * Correct or void one entry (reason required), in a dialog over the day's list, with its history below the form.
 * A voided entry is history only. A save closes the dialog, loads the list and the shift summary again, and confirms.
 */
export function EntryEditor({ entry, onClose, onChanged, onConflict }: { entry: AdminEntry; onClose: () => void; onChanged: () => void; onConflict: () => void }) {
  const repo = useAdminRepo();
  const refreshShifts = useRefreshShifts();
  const notify = useNotify();
  return (
    <Dialog form wide title={t('admin.entry.dialogTitle', { reg: entry.regNoSnapshot })} onCancel={onClose}>
      <div className="ds-stack">
        <p className="ds-field__hint">{t('admin.entry.subLine', { when: dayMonthTime(new Date(entry.deviceCreatedAt)), officer: entry.officerNameSnapshot })}</p>
        {entry.isVoided ? (
          <>
            <div className="ds-banner ds-banner--neutral" role="status">
              <span>{t('admin.entry.alreadyVoided')}</span>
            </div>
            <DialogActions>
              <button type="button" className="ds-btn ds-btn--secondary" onClick={onClose}>
                {t('admin.back')}
              </button>
            </DialogActions>
          </>
        ) : (
          <CorrectionForm
            key={entry.id}
            entry={entry}
            actions={{
              save: (changes, reason) => repo.editEntry(entry.id, changes, reason),
              voidIt: (reason) => repo.voidEntry(entry.id, reason),
              onDone: (what) => {
                refreshShifts();
                onChanged();
                notify(t(what === 'saved' ? 'admin.saved.entry' : 'admin.saved.entryVoided'));
                onClose();
              },
              onConflict,
              onCancel: onClose,
            }}
          />
        )}
        <HistoryCard entryId={entry.id} />
      </div>
    </Dialog>
  );
}
