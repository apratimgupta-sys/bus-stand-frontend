import { t } from 'i18next';
import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { useServices } from '@/app/services';
import { Icon } from '@/components/Icon';

/** Counter entries still waiting on this device: they upload only after a counter sign-in. */
export function PendingCounterNotice() {
  const { db } = useServices();
  const [count, setCount] = useState(0);
  useEffect(() => {
    const sub = liveQuery(() => db.outbox.count()).subscribe({ next: setCount, error: () => setCount(0) });
    return () => sub.unsubscribe();
  }, [db]);
  if (count === 0) return null;
  return (
    <div className="ds-banner ds-banner--warn" role="status">
      <Icon name="alert-circle" />
      <span>{t('admin.pendingCounter', { count })}</span>
    </div>
  );
}
