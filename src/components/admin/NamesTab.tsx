import { t } from 'i18next';
import { useCallback, useId, useRef, useState } from 'react';
import { MAX_NAME } from '@/core/limits';
import type { AdminOfficer } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { failureText } from './failureText';
import { LoadGate } from './LoadGate';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useWriteGate } from './useWriteGate';

/** Officer names with Rename, Deactivate and Restore. */
export function NamesTab() {
  const repo = useAdminRepo();
  const load = useCallback(() => repo.officers(), [repo]);
  const { state, reload, setData } = useAdminLoad(load);
  const [renaming, setRenaming] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  /** The change that failed for lack of a connection: Retry sends it again. */
  const [offline, setOffline] = useState<{ id: string; retry: () => void; starting?: boolean } | null>(null);
  const gate = useWriteGate();
  const inFlight = useRef(false);
  const nameId = useId();

  async function change(all: AdminOfficer[], o: AdminOfficer, changes: { name?: string; isActive?: boolean }) {
    if (inFlight.current) return;
    inFlight.current = true;
    setError(null);
    setOffline(null);
    gate.clear();
    const r = await repo.updateOfficer(o.id, changes);
    inFlight.current = false;
    if (r.ok) {
      setData(all.map((x) => (x.id === o.id ? r.value : x)));
      setRenaming(null);
    } else if (r.failure === 'offline') {
      gate.setNetFail(true);
      setOffline({ id: o.id, retry: () => void change(all, o, changes) });
    } else if (r.failure === 'starting') {
      setOffline({ id: o.id, retry: () => void change(all, o, changes), starting: true });
    } else {
      setError({ id: o.id, text: failureText(r.failure, { conflict: t('admin.manage.nameConflict'), validation: t('admin.manage.nameInvalid', { max: MAX_NAME }) }) });
    }
  }

  function saveName(all: AdminOfficer[], o: AdminOfficer, text: string) {
    const name = text.trim();
    if (name === '' || name.length > MAX_NAME) return setError({ id: o.id, text: t('admin.manage.nameInvalid', { max: MAX_NAME }) });
    if (name === o.name) return setRenaming(null);
    void change(all, o, { name });
  }

  return (
    <LoadGate state={state} onRetry={reload}>
      {(officers) =>
        officers.length === 0 ? (
          <div className="ds-empty">
            <p className="ds-empty__body">{t('admin.manage.noNames')}</p>
          </div>
        ) : (
          <ul className="ds-list app-plain">
            {officers.map((o) => (
              <li key={o.id} className="app-item">
                <div className="ds-row ds-row--wrap">
                  <span className="ds-row__main">
                    <span className="ds-row__title">{o.name}</span>
                    {!o.isActive && <span className="ds-row__meta">{t('admin.manage.deactivated')}</span>}
                  </span>
                  <span className="ds-row__actions">
                    <button
                      type="button"
                      className="ds-btn ds-btn--secondary ds-btn--sm"
                      aria-label={`${t('admin.manage.rename')} ${o.name}`}
                      onClick={() => {
                        setError(null);
                        setRenaming(renaming?.id === o.id ? null : { id: o.id, text: o.name });
                      }}
                    >
                      {t('admin.manage.rename')}
                    </button>
                    <button
                      type="button"
                      className="ds-btn ds-btn--secondary ds-btn--sm"
                      aria-label={`${t(o.isActive ? 'admin.manage.deactivate' : 'admin.manage.restore')} ${o.name}`}
                      disabled={gate.blocked}
                      onClick={() => void change(officers, o, { isActive: !o.isActive })}
                    >
                      {t(o.isActive ? 'admin.manage.deactivate' : 'admin.manage.restore')}
                    </button>
                  </span>
                </div>
                {renaming?.id === o.id && (
                  <form
                    className="app-editor ds-stack"
                    noValidate
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!gate.blocked) saveName(officers, o, renaming.text);
                    }}
                  >
                    <div className="ds-field">
                      <label htmlFor={nameId} className="ds-label">
                        {t('admin.manage.nameLabel')}
                      </label>
                      <input
                        id={nameId}
                        className="ds-input"
                        type="text"
                        value={renaming.text}
                        onChange={(e) => setRenaming({ id: o.id, text: e.target.value })}
                        maxLength={MAX_NAME}
                        autoComplete="off"
                      />
                    </div>
                    <div className="ds-cluster ds-cluster--end">
                      <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={() => setRenaming(null)}>
                        {t('admin.manage.cancel')}
                      </button>
                      <button type="submit" className="ds-btn ds-btn--primary ds-btn--sm" disabled={gate.blocked}>
                        {t('admin.manage.saveChanges')}
                      </button>
                    </div>
                  </form>
                )}
                {offline?.id === o.id && (
                  <div className="app-item__note">
                    {offline.starting ? <StartingNotice saving onRetry={offline.retry} /> : <OfflineNotice onRetry={offline.retry} />}
                  </div>
                )}
                {error?.id === o.id && (
                  <p className="ds-field__error app-item__note" role="alert">
                    {error.text}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )
      }
    </LoadGate>
  );
}
