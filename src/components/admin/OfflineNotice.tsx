import { t } from 'i18next';
import { useContext } from 'react';
import { Icon } from '@/components/Icon';
import { OfflineText } from './offlineText';

/** Neutral notice: admin changes need a connection and are never queued. With `onRetry` it repeats the failed call. */
export function OfflineNotice({ onRetry }: { onRetry?: () => void }) {
  const text = useContext(OfflineText);
  return (
    <div className="ds-banner ds-banner--neutral app-notice" role="status">
      <Icon name="info" />
      <span className="app-grow">{t(text)}</span>
      {onRetry && (
        <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={onRetry}>
          {t('admin.retry')}
        </button>
      )}
    </div>
  );
}
