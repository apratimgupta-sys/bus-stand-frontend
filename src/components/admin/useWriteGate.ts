import { useEffect, useState } from 'react';
import { useOnline } from '@/state/useOnline';

/**
 * Admin changes need a connection and are never queued. `blocked` turns every save off while the browser
 * is offline, and after a save failed for lack of a connection (until Retry, or the browser is back online).
 */
export function useWriteGate() {
  const online = useOnline();
  const [netFail, setNetFail] = useState(false);
  useEffect(() => {
    const clear = () => setNetFail(false);
    window.addEventListener('online', clear);
    return () => window.removeEventListener('online', clear);
  }, []);
  return { blocked: !online || netFail, netFail, setNetFail };
}
