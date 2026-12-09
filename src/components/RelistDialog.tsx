import { t } from 'i18next';
import { formatRupeesShort } from '@/core/money';
import { Dialog } from './Dialog';

/**
 * The vehicle is listed under another type than the one chosen: change the listing, or keep it. Each button
 * carries the fee that answer charges (today's fee of that type), so the officer knows what to collect.
 * A fee that is not known is left off. Closing saves nothing.
 */
export function RelistDialog({
  reg,
  listed,
  chosen,
  listedFeePaise,
  chosenFeePaise,
  busy,
  onChange,
  onKeep,
  onCancel,
}: {
  reg: string;
  listed: string;
  chosen: string;
  listedFeePaise: number | null;
  chosenFeePaise: number | null;
  busy: boolean;
  onChange: () => void;
  onKeep: () => void;
  onCancel: () => void;
}) {
  const keep =
    listedFeePaise === null
      ? t('pass.relistKeep', { listed })
      : t('pass.relistKeepFee', {
          listed,
          fee: formatRupeesShort(listedFeePaise),
        });
  const change =
    chosenFeePaise === null
      ? t('pass.relistChange', { chosen })
      : t('pass.relistChangeFee', {
          chosen,
          fee: formatRupeesShort(chosenFeePaise),
        });
  return (
    <Dialog
      title={t('pass.relistTitle', { listed })}
      onCancel={onCancel}
      actions={
        <>
          <button type="button" className="ds-btn ds-btn--secondary" onClick={onKeep} disabled={busy}>
            {keep}
          </button>
          <button type="button" className="ds-btn ds-btn--primary" onClick={onChange} disabled={busy}>
            {change}
          </button>
        </>
      }
    >
      <p className="app-dialog-lede">{t('pass.relistBody', { reg, listed, chosen })}</p>
    </Dialog>
  );
}
