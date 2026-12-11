import { t } from 'i18next';
import { syncScheduler, useSyncStatus } from '@/sync/syncScheduler';

type Tone = 'ok' | 'wait' | 'offline' | 'stopped';

/** Sync status pill; pressing it asks for a sync now. Words carry the state, colour only backs them up. */
export function SyncBadge() {
  const { state, pendingCount, errorCode, blocked } = useSyncStatus();

  let text: string;
  let tone: Tone;
  if (state === 'error') {
    if (errorCode === 'UNAUTHORIZED' || errorCode === 'EXPIRED') {
      text = t('sync.signIn');
      tone = 'stopped';
    } else if (blocked) {
      // Held until a save or an app start: the code is what support needs.
      text = t('sync.stopped', { code: errorCode ?? '?', n: pendingCount });
      tone = 'stopped';
    } else {
      text = t('sync.problem', { n: pendingCount });
      tone = 'wait';
    }
  } else if (state === 'offline') {
    text = t('sync.offline', { n: pendingCount });
    tone = 'offline';
  } else if (pendingCount > 0) {
    text = t('sync.waiting', { n: pendingCount });
    tone = 'wait';
  } else {
    text = t('sync.allSynced');
    tone = 'ok';
  }

  return (
    // ds-compliance-ok: the sync badge is a ds-badge (a design-system component) that doubles as a button; app.css resets the chrome and gives it a focus ring
    <button type="button" className={`ds-badge ds-badge--${tone} app-badge`} onClick={() => syncScheduler.nudge()}>
      {text}
    </button>
  );
}
