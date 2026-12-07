import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SyncBadge } from '@/components/SyncBadge';
import en from '@/i18n/en.json';
import { useSyncStatus } from '@/sync/syncScheduler';

describe('sync badge', () => {
  beforeEach(() => useSyncStatus.setState({ state: 'idle', pendingCount: 0, clockWarning: false }, true));
  afterEach(() => useSyncStatus.setState({ state: 'idle', pendingCount: 0, clockWarning: false }, true));

  it('a timeout while online (status error, TIMEOUT) reads as an upload problem, not Offline', () => {
    useSyncStatus.setState({ state: 'error', errorCode: 'TIMEOUT', blocked: false, pendingCount: 2 });
    render(<SyncBadge />);
    expect(screen.getByRole('button')).toHaveTextContent('Upload problem — will retry · 2 waiting');
    expect(screen.queryByText(/Offline/)).toBeNull();
  });

  it('offline still reads Offline', () => {
    useSyncStatus.setState({ state: 'offline', errorCode: 'NETWORK', pendingCount: 1 });
    render(<SyncBadge />);
    expect(screen.getByRole('button')).toHaveTextContent('Offline · 1 waiting');
    expect(en.sync.offline).toContain('Offline');
  });
});
