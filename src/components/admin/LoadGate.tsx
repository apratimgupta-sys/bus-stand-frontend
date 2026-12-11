import { t } from 'i18next';
import type { ReactNode } from 'react';
import { Icon } from '@/components/Icon';
import type { Loaded } from '@/state/useAdmin';
import { OfflineNotice } from './OfflineNotice';
import { StartingNotice } from './StartingNotice';

/** Loading text, the offline notice with Retry, or a retry banner for any other failure; else the data. */
export function LoadGate<T>({ state, onRetry, children }: { state: Loaded<T>; onRetry: () => void; children: (data: T) => ReactNode }) {
  if (state.status === 'loading') {
    return (
      <div className="ds-empty ds-empty--plain" role="status">
        <p className="ds-empty__body">{t('admin.loading')}</p>
      </div>
    );
  }
  if (state.status === 'failed') {
    if (state.failure === 'offline') return <OfflineNotice onRetry={onRetry} />;
    if (state.failure === 'starting') return <StartingNotice onRetry={onRetry} />;
    return (
      <div className="ds-banner ds-banner--danger app-notice" role="alert">
        <Icon name="alert-triangle" />
        <span className="app-grow">{t('admin.loadFailed')}</span>
        <button type="button" className="ds-btn ds-btn--secondary ds-btn--sm" onClick={onRetry}>
          {t('admin.retry')}
        </button>
      </div>
    );
  }
  return <>{children(state.data)}</>;
}
