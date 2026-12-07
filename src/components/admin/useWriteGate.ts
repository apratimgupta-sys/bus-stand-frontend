import { useEffect, useState } from 'react';
import { useOnline } from '@/state/useOnline';

/**
 * Admin changes need a connection and are never queued. `blocked` turns every save off while the browser
 * is offline, and after a save failed for lack of a connection (until Retry, or the browser is back online).
 * `starting` is a save that got no answer in time while online (a sleeping server): it only shows a notice,
 * the person may press Save or Retry again.
 */
export function useWriteGate() {
  const online = useOnline();
  const [netFail, setNetFail] = useState(false);
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    const clear = () => setNetFail(false);
    window.addEventListener('online', clear);
    return () => window.removeEventListener('online', clear);
  }, []);
  /** Called when a save begins: forgets what the last one reported. */
  const clear = () => {
    setNetFail(false);
    setStarting(false);
  };
  return { blocked: !online || netFail, netFail, setNetFail, starting, setStarting, clear };
}
