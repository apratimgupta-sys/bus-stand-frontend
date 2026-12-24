import { t } from 'i18next';
import { useId, useState, type FormEvent } from 'react';
import { ApiError, NetworkError, isServerStarting } from '@/api/apiClient';
import { useServices } from '@/app/services';
import { Icon } from '@/components/Icon';
import { InstallBanner } from '@/components/InstallBanner';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { useSessionStore } from '@/state/session';

/** A sleeping server (Render free plan) may need a minute: try this many times in all, with no input. */
const SIGN_IN_ATTEMPTS = 3;

function messageFor(e: unknown): string {
  if (isServerStarting(e)) return t('login.errorStillStarting');
  if (e instanceof NetworkError) return t('login.errorOffline');
  if (e instanceof ApiError) {
    if (e.code === 'RATE_LIMITED' || e.status === 429) return t('login.errorRateLimited');
    if (e.status === 401) return t('login.errorWrongCredentials');
  }
  return t('login.errorGeneric');
}

/**
 * Counter and admin sign-in. On success the session store changes and the route guards take the person
 * home (officer: Today or the duty picker, admin: Daily record), so this screen never navigates itself.
 */
export default function LoginScreen() {
  const { auth } = useServices();
  const expired = useSessionStore((s) => s.state === 'expired');
  const passwordChanged = useSessionStore((s) => s.passwordChanged);
  const ids = { user: useId(), pass: useId(), error: useId() };
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const canSubmit = !busy && username.trim().length > 0 && password.length > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    setStarting(false);
    for (let attempt = 1; ; attempt++) {
      try {
        await auth.login(username.trim(), password);
        useSessionStore.setState({ passwordChanged: false });
        return;
      } catch (err) {
        if (isServerStarting(err) && attempt < SIGN_IN_ATTEMPTS) {
          setStarting(true); // the server is waking up: ask again without the person doing anything
          continue;
        }
        setStarting(false);
        setError(messageFor(err));
        setBusy(false);
        return;
      }
    }
  }

  const label = busy ? t('login.signingIn') : t('login.signIn');

  return (
    <main className="ds-root app-screen app-login">
      <div className="app-column app-login__inner">
        <div className="app-brand">
          <div className="app-brand__top">
            <div className="app-brand__tile">
              <Icon name="bus" size={30} strokeWidth={1.8} />
            </div>
            <LanguageSwitch disabled={busy} />
          </div>
          <div className="app-stack app-stack--tight">
            <p className="ds-overline app-org">{t('login.org')}</p>
            <h1 className="title-xl app-title">{t('login.title')}</h1>
            <p className="app-lede">{t('login.subtitle')}</p>
          </div>
        </div>

        {passwordChanged && (
          <div className="ds-banner ds-banner--info" role="status">
            <Icon name="check" />
            <span>{t('login.passwordChanged')}</span>
          </div>
        )}
        {expired && !passwordChanged && (
          <div className="ds-banner ds-banner--warn" role="status">
            <Icon name="lock" />
            <span>{t('login.expired')}</span>
          </div>
        )}

        <form className="app-stack app-form" onSubmit={(e) => void submit(e)} noValidate>
          <div className="ds-field">
            <label className="ds-label" htmlFor={ids.user}>
              {t('login.username')}
            </label>
            <input
              id={ids.user}
              className="ds-input"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              readOnly={busy}
              aria-describedby={error ? ids.error : undefined}
            />
          </div>
          <div className="ds-field">
            <label className="ds-label" htmlFor={ids.pass}>
              {t('login.password')}
            </label>
            <input
              id={ids.pass}
              className="ds-input"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              readOnly={busy}
              aria-describedby={error ? ids.error : undefined}
            />
          </div>
          <button type="submit" className="ds-btn ds-btn--primary ds-btn--block" disabled={!canSubmit} aria-busy={busy}>
            {label}
          </button>
          {starting && (
            <p className="ds-field__hint" role="status">
              {t('login.serverStarting')}
            </p>
          )}
          {error && (
            <p id={ids.error} className="ds-field__error" role="alert">
              {error}
            </p>
          )}
        </form>

        <InstallBanner />

        <p className="app-login__foot">
          <span>{t('login.roles')}</span>
          <span>{t('login.version')}</span>
        </p>
      </div>
    </main>
  );
}
