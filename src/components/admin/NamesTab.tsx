import { t } from 'i18next';
import { useCallback, useId, useRef, useState, type ReactNode } from 'react';
import { Dialog, DialogActions, useDialogBusy } from '@/components/Dialog';
import { MAX_NAME } from '@/core/limits';
import type { AdminOfficer } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { failureText } from './failureText';
import { LoadGate } from './LoadGate';
import { useNotify } from './Notify';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';
import { useWriteGate } from './useWriteGate';

/** Rename: one field in a dialog. The messages about the save (offline, rejected) show here, above the buttons. */
function RenameDialog({
  officer,
  text,
  busy,
  blocked,
  notice,
  onChange,
  onSave,
  onCancel,
}: {
  officer: AdminOfficer;
  text: string;
  busy: boolean;
  blocked: boolean;
  notice: ReactNode;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const id = useId();
  const formId = useId();
  useDialogBusy(busy);
  return (
    <Dialog form title={t('admin.manage.renameTitle', { name: officer.name })} onCancel={onCancel}>
      <form
        id={formId}
        className="ds-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked && !busy) onSave();
        }}
      >
        <div className="ds-field">
          <label htmlFor={id} className="ds-label">
            {t('admin.manage.nameLabel')}
          </label>
          <input id={id} className="ds-input" type="text" value={text} onChange={(e) => onChange(e.target.value)} maxLength={MAX_NAME} autoComplete="off" />
        </div>
        {notice}
        <DialogActions>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onCancel} disabled={busy}>
            {t('admin.manage.cancel')}
          </button>
          <button type="submit" form={formId} className="ds-btn ds-btn--primary" disabled={blocked || busy}>
            {t('admin.manage.saveChanges')}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}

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
  const notify = useNotify();
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function change(all: AdminOfficer[], o: AdminOfficer, changes: { name?: string; isActive?: boolean }) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(null);
    setOffline(null);
    gate.clear();
    const r = await repo.updateOfficer(o.id, changes);
    inFlight.current = false;
    setBusy(false);
    if (r.ok) {
      setData(all.map((x) => (x.id === o.id ? r.value : x)));
      if (changes.name !== undefined) {
        setRenaming(null);
        notify(t('admin.saved.officer'));
      }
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
          <>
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
                        aria-haspopup="dialog"
                        aria-label={t('admin.manage.renameLabel', { name: o.name })}
                        onClick={() => {
                          setError(null);
                          setRenaming({ id: o.id, text: o.name });
                        }}
                      >
                        {t('admin.manage.rename')}
                      </button>
                      <button
                        type="button"
                        className="ds-btn ds-btn--secondary ds-btn--sm"
                        aria-label={t(o.isActive ? 'admin.manage.deactivateLabel' : 'admin.manage.restoreLabel', { name: o.name })}
                        disabled={gate.blocked}
                        onClick={() => void change(officers, o, { isActive: !o.isActive })}
                      >
                        {t(o.isActive ? 'admin.manage.deactivate' : 'admin.manage.restore')}
                      </button>
                    </span>
                  </div>
                  {renaming?.id !== o.id && offline?.id === o.id && (
                    <div className="app-item__note">
                      {offline.starting ? <StartingNotice saving onRetry={offline.retry} /> : <OfflineNotice onRetry={offline.retry} />}
                    </div>
                  )}
                  {renaming?.id !== o.id && error?.id === o.id && (
                    <p className="ds-field__error app-item__note" role="alert">
                      {error.text}
                    </p>
                  )}
                </li>
              ))}
            </ul>
            {renaming &&
              (() => {
                const o = officers.find((x) => x.id === renaming.id);
                if (!o) return null;
                return (
                  <RenameDialog
                    officer={o}
                    text={renaming.text}
                    busy={busy}
                    blocked={gate.blocked}
                    onChange={(text) => setRenaming({ id: o.id, text })}
                    onSave={() => saveName(officers, o, renaming.text)}
                    onCancel={() => {
                      setError(null);
                      setOffline(null);
                      setRenaming(null);
                    }}
                    notice={
                      <>
                        {offline?.id === o.id && (offline.starting ? <StartingNotice saving onRetry={offline.retry} /> : <OfflineNotice onRetry={offline.retry} />)}
                        {error?.id === o.id && (
                          <p className="ds-field__error" role="alert">
                            {error.text}
                          </p>
                        )}
                      </>
                    }
                  />
                );
              })()}
          </>
        )
      }
    </LoadGate>
  );
}
