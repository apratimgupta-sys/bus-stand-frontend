import { t } from 'i18next';
import { useSyncStatus } from '@/sync/syncScheduler';
import { Icon } from './Icon';

/** Shown when the device clock was more than 5 minutes off the server's at the last pull. */
export function ClockBanner() {
  const warn = useSyncStatus((s) => s.clockWarning);
  if (!warn) return null;
  return (
    <div className="ds-banner ds-banner--warn" role="status">
      <Icon name="alert-triangle" />
      <span>{t('counter.phoneDateWrong')}</span>
    </div>
  );
}
