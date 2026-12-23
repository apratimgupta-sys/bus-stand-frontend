import { t } from 'i18next';
import { useState } from 'react';
import { useServices } from '@/app/services';
import { Dialog } from './Dialog';

/**
 * Sign out. With entries still waiting to upload it asks first; it never refuses: the entries stay on
 * this device and upload after the next counter sign-in.
 */
export function SignOutButton({ className = 'ds-btn--secondary ds-btn--sm' }: { className?: string }) {
  const { auth, db } = useServices();
  const [pending, setPending] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    setError(false);
    try {
      await auth.logout();
      // The session store changes and the guards take the screen to /login.
    } catch {
      setError(true);
      setBusy(false);
      setPending(null);
    }
  }

  async function ask() {
    const n = await db.outbox.count().catch(() => 0);
    if (n > 0) setPending(n);
    else void signOut();
  }

  return (
    <>
      <button type="button" className={`ds-btn ${className}`} onClick={() => void ask()} disabled={busy}>
        {t('duty.signOut')}
      </button>
      {error && (
        <p className="ds-field__error" role="alert">
          {t('duty.signOutFailed')}
        </p>
      )}
      {pending !== null && (
        <Dialog
          title={t('duty.signOutTitle')}
          onCancel={() => setPending(null)}
          actions={
            <>
              <button type="button" className="ds-btn ds-btn--secondary" onClick={() => setPending(null)}>
                {t('duty.signOutCancel')}
              </button>
              <button type="button" className="ds-btn ds-btn--danger" onClick={() => void signOut()} disabled={busy}>
                {t('duty.signOut')}
              </button>
            </>
          }
        >
          {t('duty.signOutConfirm', { count: pending })}
        </Dialog>
      )}
    </>
  );
}
