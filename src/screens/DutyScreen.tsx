import { t } from 'i18next';
import { useEffect, useId, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useServices } from '@/app/services';
import { Icon } from '@/components/Icon';
import { LanguageSwitch } from '@/components/LanguageSwitch';
import { SignOutButton } from '@/components/SignOutButton';
import { COUNTER_HOME } from '@/config/features';
import { ValidationError } from '@/core/errors';
import { nameKey } from '@/core/keys';
import type { Officer } from '@/db/schema';
import { createOfficerRepo } from '@/repos/officerRepo';
import { onSyncRunComplete, syncScheduler } from '@/sync/syncScheduler';

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts;
  return letters.map((p) => Array.from(p ?? '')[0]?.toUpperCase() ?? '').join('');
}

function messageFor(e: unknown, typed: string): string {
  if (!(e instanceof ValidationError)) return t('duty.errorGeneric');
  if (typed.trim().length === 0) return t('duty.errorNameEmpty');
  if (typed.includes('\u0000')) return t('duty.errorNameBadChar');
  return t('duty.errorNameInvalid');
}

/** Start of duty: pick, or add, the officer whose name is stamped on every entry. */
export default function DutyScreen() {
  const { db, duty } = useServices();
  const navigate = useNavigate();
  const officerRepo = useMemo(() => createOfficerRepo(db), [db]);
  const ids = { search: useId(), name: useId(), error: useId() };

  const [all, setAll] = useState<Officer[]>([]);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Listed now and after every sync run: on a first sign-in the names arrive with the first pull.
  useEffect(() => {
    let live = true;
    const load = () => {
      officerRepo
        .listActive()
        .catch((): Officer[] => [])
        .then((list) => {
          if (live) setAll(list);
        });
    };
    load();
    const off = onSyncRunComplete(load);
    return () => {
      live = false;
      off();
    };
  }, [officerRepo]);

  const shown = useMemo(() => {
    const q = nameKey(query);
    return q ? all.filter((o) => o.nameKey.includes(q)) : all;
  }, [all, query]);

  async function choose(officer: Officer) {
    if (busy) return;
    setBusy(true);
    try {
      await duty.set(officer.id);
      void navigate(COUNTER_HOME);
    } catch {
      setError(t('duty.errorGeneric'));
      setBusy(false);
    }
  }

  async function add() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const officer = await officerRepo.add(name);
      await duty.set(officer.id);
      syncScheduler.nudge();
      void navigate(COUNTER_HOME);
    } catch (e) {
      setError(messageFor(e, name));
      setBusy(false);
    }
  }

  return (
    <main className="ds-root app-screen">
      <header className="ds-header">
        <div className="app-column app-stack app-stack--tight">
          <div className="app-header-lang">
            <LanguageSwitch disabled={busy} />
          </div>
          <div className="app-header-row">
            <p className="ds-overline">{t('duty.startLabel')}</p>
            <SignOutButton />
          </div>
          <h1 className="title-lg app-title">{t('duty.title')}</h1>
          <p className="app-lede">{t('duty.helper')}</p>
        </div>
      </header>

      <div className="app-column app-body app-grow">
        <div className="app-search">
          <label htmlFor={ids.search} className="app-sr-only">
            {t('duty.searchLabel')}
          </label>
          <Icon name="search" size={18} />
          <input
            id={ids.search}
            className="app-search__input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('duty.searchLabel')}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
          />
        </div>

        <ul className="app-officers" aria-label={t('duty.listLabel')}>
          {shown.map((o) => (
            <li key={o.id}>
              <button type="button" className="ds-row app-officer" onClick={() => void choose(o)} disabled={busy}>
                <span className="app-officer__avatar" aria-hidden="true">
                  {initials(o.name)}
                </span>
                <span className="app-officer__name">{o.name}</span>
                <Icon name="forward" size={18} />
              </button>
            </li>
          ))}
        </ul>
        {shown.length === 0 && all.length > 0 && <p className="ds-field__hint app-empty">{t('duty.noMatches')}</p>}
      </div>

      <footer className="app-footer app-footer--add">
        <form
          className="app-column app-stack app-stack--tight"
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
          noValidate
        >
          <p className="app-addprompt">{t('duty.addPrompt')}</p>
          <div className="app-addrow">
            <label htmlFor={ids.name} className="app-sr-only">
              {t('duty.addLabel')}
            </label>
            <input
              id={ids.name}
              className="ds-input"
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              placeholder={t('duty.addLabel')}
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? ids.error : undefined}
            />
            <button type="submit" className="ds-btn ds-btn--primary" disabled={busy}>
              {t('duty.addButton')}
            </button>
          </div>
          {error && (
            <p id={ids.error} className="ds-field__error" role="alert">
              {error}
            </p>
          )}
        </form>
      </footer>
    </main>
  );
}
