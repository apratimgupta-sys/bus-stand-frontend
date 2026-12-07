import { t } from 'i18next';
import { usePersistenceStore } from '@/pwa/storage';
import { Icon } from './Icon';

/** Shown when the browser refused to keep this site's storage, so saved entries could be cleared. */
export function StorageBanner() {
  const status = usePersistenceStore((s) => s.status);
  if (status !== 'denied') return null;
  return (
    <div className="ds-banner ds-banner--warn" role="status">
      <Icon name="alert-triangle" />
      <span>{t('storage.denied')}</span>
    </div>
  );
}
