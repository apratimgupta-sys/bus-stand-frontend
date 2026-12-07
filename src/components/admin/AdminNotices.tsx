import { useOnline } from '@/state/useOnline';
import { OfflineNotice } from './OfflineNotice';
import { PendingCounterNotice } from './PendingCounterNotice';

/** What every admin screen says first: offline, and counter entries stuck on this device. */
export function AdminNotices() {
  const online = useOnline();
  return (
    <>
      {!online && <OfflineNotice />}
      <PendingCounterNotice />
    </>
  );
}
