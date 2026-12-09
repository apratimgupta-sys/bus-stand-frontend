import { t } from 'i18next';
import { Dialog } from './Dialog';

/** The vehicle is listed under another type than the one chosen: change the listing, or keep it. Closing saves nothing. */
export function RelistDialog({
  reg,
  listed,
  chosen,
  busy,
  onChange,
  onKeep,
  onCancel,
}: {
  reg: string;
  listed: string;
  chosen: string;
  busy: boolean;
  onChange: () => void;
  onKeep: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      title={t('pass.relistTitle', { listed })}
      onCancel={onCancel}
      actions={
        <>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onKeep} disabled={busy}>
            {t('pass.relistKeep', { listed })}
          </button>
          <button type="button" className="ds-btn ds-btn--primary" onClick={onChange} disabled={busy}>
            {t('pass.relistChange', { chosen })}
          </button>
        </>
      }
    >
      <p className="app-dialog-lede">{t('pass.relistBody', { reg, listed, chosen })}</p>
    </Dialog>
  );
}
