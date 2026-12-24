import { t } from 'i18next';
import { useRef, useState } from 'react';
import { useServices } from '@/app/services';
import { Dialog } from '@/components/Dialog';
import { MIN_PASSWORD } from '@/core/limits';
import type { AdminFailure } from '@/repos/adminRepo';
import { useSessionStore } from '@/state/session';
import { useAdminRepo } from '@/state/useAdmin';
import { failureText } from './failureText';
import { OfflineNotice } from './OfflineNotice';
import { PasswordField } from './PasswordField';
import { StartingNotice } from './StartingNotice';
import { useWriteGate } from './useWriteGate';

/**
 * Changes the admin's own password. Asks for the current one, so an unlocked phone is not enough. The server
 * signs out every admin device; this one goes to the sign-in screen, which proves the new password was noted.
 */
export function AdminPasswordForm() {
  const repo = useAdminRepo();
  const { auth } = useServices();
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const gate = useWriteGate();
  const inFlight = useRef(false);
  /** A change got no answer, so it may have been made: "wrong password" can then mean that it was. */
  const unanswered = useRef(false);

  function problem(): string | null {
    if (!current) return t('admin.adminPassword.currentMissing');
    if (password.length < MIN_PASSWORD || !password.trim()) return t('admin.password.tooShort', { min: MIN_PASSWORD });
    if (password !== confirm) return t('admin.password.mismatch');
    if (password === current) return t('admin.adminPassword.same');
    return null;
  }

  function review() {
    const found = problem();
    setError(found);
    if (!found) setAsking(true);
  }

  function explain(failure: AdminFailure): string {
    if (failure === 'wrongPassword') return t(unanswered.current ? 'admin.adminPassword.maybeChanged' : 'admin.adminPassword.wrong');
    if (failure === 'rateLimited') return t('login.errorRateLimited');
    return failureText(failure, { conflict: t('admin.saveFailed'), validation: t('admin.saveFailed') });
  }

  async function submit() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    gate.clear();
    const r = await repo.changeAdminPassword(current, password);
    if (r.ok) {
      useSessionStore.setState({ passwordChanged: true });
      try {
        await auth.logout(); // the route guards then show the sign-in screen
        return;
      } catch {
        // This device could not clear its session. The server refuses it anyway; say what to do.
        unanswered.current = true;
        inFlight.current = false;
        setBusy(false);
        setAsking(false);
        return setError(t('admin.adminPassword.maybeChanged'));
      }
    }
    inFlight.current = false;
    setBusy(false);
    setAsking(false);
    if (r.failure === 'offline' || r.failure === 'starting') {
      unanswered.current = true;
      if (r.failure === 'offline') gate.setNetFail(true);
      else gate.setStarting(true);
    } else {
      setError(explain(r.failure));
    }
  }

  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    setError(null);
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
      <h2 className="ds-section__title">{t('admin.adminPassword.title')}</h2>
      <p className="app-banner-text">{t('admin.adminPassword.note')}</p>
      <PasswordField label={t('admin.adminPassword.currentLabel')} autoComplete="current-password" value={current} onChange={edit(setCurrent)} />
      <PasswordField
        label={t('admin.adminPassword.newLabel')}
        autoComplete="new-password"
        value={password}
        onChange={edit(setPassword)}
        hint={t('admin.password.hint', { min: MIN_PASSWORD })}
      />
      <PasswordField label={t('admin.adminPassword.confirmLabel')} autoComplete="new-password" value={confirm} onChange={edit(setConfirm)} />
      {gate.netFail && <OfflineNotice onRetry={() => void submit()} />}
      {gate.starting && <StartingNotice saving onRetry={() => void submit()} />}
      {error && (
        <p className="ds-field__error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="ds-btn ds-btn--primary" disabled={busy || gate.blocked}>
        {t('admin.adminPassword.save')}
      </button>

      {asking && (
        <Dialog
          title={t('admin.adminPassword.confirmTitle')}
          onCancel={() => setAsking(false)}
          actions={
            <>
              <button type="button" className="ds-btn ds-btn--secondary" onClick={() => setAsking(false)} disabled={busy}>
                {t('admin.manage.cancel')}
              </button>
              <button type="button" className="ds-btn ds-btn--danger" onClick={() => void submit()} disabled={busy || gate.blocked}>
                {t('admin.adminPassword.confirmAction')}
              </button>
            </>
          }
        >
          {t('admin.adminPassword.confirmBody')}
        </Dialog>
      )}
    </form>
  );
}
