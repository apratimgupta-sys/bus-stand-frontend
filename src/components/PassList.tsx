import { t } from 'i18next';
import { Link } from 'react-router';
import { istTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { Pass } from '@/db/schema';
import { vehicleTypeLabel } from '@/i18n/vehicleType';
import { StatusGlyph } from './StatusGlyph';

/** Today's passes, newest first: the type, then the registration when one was entered. The whole row opens the pass; voided rows stay, struck through. */
export function PassList({ passes }: { passes: Pass[] }) {
  if (passes.length === 0) {
    return (
      <div className="ds-card app-empty">
        <p className="ds-field__hint">{t('pass.emptyToday')}</p>
      </div>
    );
  }
  return (
    <>
      <div className="ds-list">
        {passes.map((p) => (
          <Link key={p.id} to={`/pass/${p.id}`} data-testid={`pass-row-${p.id}`} className={p.isVoided ? 'ds-row ds-row--void' : 'ds-row'}>
            <span className="ds-row__time">{istTime(p.deviceCreatedAt)}</span>
            <span className="ds-row__main">
              <span className="ds-row__title">{vehicleTypeLabel(p.vehicleTypeNameSnapshot)}</span>
              {p.regNoSnapshot !== null && <span className="ds-row__meta">{p.regNoSnapshot}</span>}
            </span>
            {p.feeDiffers && <span className="ds-flag ds-flag--warn">{t('pass.feeDiffers')}</span>}
            <span className="ds-row__figure">{formatPaise(p.feePaise)}</span>
            {p.isVoided ? <span className="app-voidchip">{t('counter.voidChip')}</span> : <StatusGlyph state={p.syncState} />}
          </Link>
        ))}
      </div>
    </>
  );
}
