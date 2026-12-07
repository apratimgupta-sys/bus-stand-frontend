import { t } from 'i18next';
import { useNavigate } from 'react-router';
import type { AdminEntry } from '@/repos/adminRepo';
import { useAdminRepo } from '@/state/useAdmin';
import { CorrectionForm } from './CorrectionForm';
import { HistoryCard } from './HistoryCard';

/** Correct or void one entry (reason required), with its history below. A voided entry is history only. */
export function EntryEditor({ entry, date, onConflict }: { entry: AdminEntry; date: string; onConflict: () => void }) {
  const repo = useAdminRepo();
  const navigate = useNavigate();
  return (
    <>
      {entry.isVoided ? (
        <div className="ds-banner ds-banner--neutral" role="status">
          <span>{t('admin.entry.alreadyVoided')}</span>
        </div>
      ) : (
        <CorrectionForm
          key={entry.id}
          entry={entry}
          actions={{
            save: (changes, reason) => repo.editEntry(entry.id, changes, reason),
            voidIt: (reason) => repo.voidEntry(entry.id, reason),
            onDone: () => void navigate(`/admin?date=${date}`),
            onConflict,
          }}
        />
      )}
      <HistoryCard entryId={entry.id} />
    </>
  );
}
