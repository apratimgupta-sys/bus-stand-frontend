import { t } from 'i18next';
import { useRef, useState } from 'react';
import { Dialog } from '@/components/Dialog';
import { MIN_PASSWORD } from '@/core/limits';
import { useAdminRepo } from '@/state/useAdmin';
import { AdminPasswordForm } from './AdminPasswordForm';
import { failureText } from './failureText';
import { OfflineNotice } from './OfflineNotice';
import { PasswordField } from './PasswordField';
import { StartingNotice } from './StartingNotice';
import { useWriteGate } from './useWriteGate';

/** The counter's password, then the admin's own. */
export function PasswordTab() {
  return (
    <>
      <CounterPasswordForm />
      <AdminPasswordForm />
    </>
  );
}

/** Changes the shared counter login password. Asks first: every counter device is signed out. */
function CounterPasswordForm() {
  const repo = useAdminRepo();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const gate = useWriteGate();
  const inFlight = useRef(false);

  function review() {
    if (password.length < MIN_PASSWORD) return setMessage({ ok: false, text: t('admin.password.tooShort', { min: MIN_PASSWORD }) });
    if (password !== confirm) return setMessage({ ok: false, text: t('admin.password.mismatch') });
    setMessage(null);
    setAsking(true);
  }

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage(null);
    gate.clear();
    const r = await repo.changeCounterPassword(password);
    inFlight.current = false;
    setBusy(false);
    setAsking(false);
    if (r.ok) {
      setPassword('');
      setConfirm('');
      setMessage({ ok: true, text: t('admin.password.done') });
    } else if (r.failure === 'offline') {
      gate.setNetFail(true);
    } else if (r.failure === 'starting') {
      gate.setStarting(true);
    } else {
      setMessage({ ok: false, text: failureText(r.failure, { conflict: t('admin.saveFailed'), validation: t('admin.password.tooShort', { min: MIN_PASSWORD }) }) });
    }
  }

  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    setMessage(null);
  };

  return (
    <form
      className="ds-card ds-card--pad ds-stack ds-measure"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!gate.blocked) review();
      }}
    >
      <h2 className="ds-section__title">{t('admin.password.title')}</h2>
      <p className="app-banner-text">{t('admin.password.note')}</p>
      <PasswordField
        label={t('admin.password.newLabel')}
        autoComplete="new-password"
        value={password}
        onChange={edit(setPassword)}
        hint={t('admin.password.hint', { min: MIN_PASSWORD })}
      />
      <PasswordField label={t('admin.password.confirmLabel')} autoComplete="new-password" value={confirm} onChange={edit(setConfirm)} />
      {gate.netFail && <OfflineNotice onRetry={() => void submit()} />}
      {gate.starting && <StartingNotice saving onRetry={() => void submit()} />}
      {message && (
        <p className={message.ok ? 'ds-field__hint app-saved' : 'ds-field__error'} role="alert">
          {message.text}
        </p>
      )}
      <button type="submit" className="ds-btn ds-btn--primary" disabled={busy || gate.blocked}>
        {t('admin.password.save')}
      </button>

      {asking && (
        <Dialog
          title={t('admin.password.confirmTitle')}
          onCancel={() => setAsking(false)}
          actions={
            <>
              <button type="button" className="ds-btn ds-btn--secondary" onClick={() => setAsking(false)}>
                {t('admin.manage.cancel')}
              </button>
              <button type="button" className="ds-btn ds-btn--danger" onClick={() => void submit()} disabled={busy || gate.blocked}>
                {t('admin.password.confirmAction')}
              </button>
            </>
          }
        >
          {t('admin.password.confirmBody')}
        </Dialog>
      )}
    </form>
  );
}
