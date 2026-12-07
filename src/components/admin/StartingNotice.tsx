import { t } from 'i18next';
import { Icon } from '@/components/Icon';

/**
 * The server did not answer in time while the browser is online: it is waking up (free hosting sleeps).
 * A load retries by itself and says so; a save waits for the person to press Retry.
 */
export function StartingNotice({ onRetry, saving = false }: { onRetry?: () => void; saving?: boolean }) {
  return (
    <div className="ds-banner ds-banner--neutral app-notice" role="status">
      <Icon name="info" />
      <span className="app-grow">{t(saving ? 'admin.serverStartingSave' : 'admin.serverStarting')}</span>
      {onRetry && (
        <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={onRetry}>
          {t('admin.retry')}
        </button>
      )}
    </div>
  );
}
