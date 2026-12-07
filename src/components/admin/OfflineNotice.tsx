import { t } from 'i18next';
import { Icon } from '@/components/Icon';

/** Neutral notice: admin changes need a connection and are never queued. With `onRetry` it repeats the failed call. */
export function OfflineNotice({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="ds-banner ds-banner--neutral app-notice" role="status">
      <Icon name="info" />
      <span className="app-grow">{t('admin.needsInternet')}</span>
      {onRetry && (
        <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={onRetry}>
          {t('admin.retry')}
        </button>
      )}
    </div>
  );
}
