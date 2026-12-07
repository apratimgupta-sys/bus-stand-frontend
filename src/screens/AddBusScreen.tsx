import { useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { AddBusSheet } from '@/components/AddBusSheet';
import type { Bus } from '@/db/schema';
import { syncScheduler } from '@/sync/syncScheduler';

/** Add bus as a page of its own (`/bus/new?reg=`). Goes on to New entry with the bus selected. */
export default function AddBusScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const leaving = useRef(false);

  /** Leaves once: a second click in the same frame would otherwise navigate twice. */
  function leave(bus?: Bus) {
    if (leaving.current) return;
    leaving.current = true;
    void navigate('/entry/new', { replace: true, state: bus ? { pickedBus: bus } : null });
  }

  return (
    <main className="ds-root app-screen">
      <AddBusSheet
        initialReg={params.get('reg') ?? ''}
        onAdded={(b) => {
          syncScheduler.nudge();
          leave(b);
        }}
        onUseExisting={leave}
        onCancel={() => leave()}
      />
    </main>
  );
}
