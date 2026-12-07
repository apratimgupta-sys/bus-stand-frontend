import { t } from 'i18next';
import type { SyncState } from '@/db/schema';
import { Icon, type IconName } from './Icon';

const GLYPH: Record<SyncState, { icon: IconName; cls: string; key: string }> = {
  pending: { icon: 'clock', cls: 'ds-glyph--wait', key: 'counter.statusPending' },
  synced: { icon: 'check', cls: 'ds-glyph--ok', key: 'counter.statusSynced' },
  needsAdmin: { icon: 'alert-triangle', cls: 'ds-glyph--admin', key: 'counter.statusNeedsAdmin' },
};

/** Small status mark at the end of an entry row: waiting, uploaded or needs admin. Shapes differ, not just colours. */
export function StatusGlyph({ state }: { state: SyncState }) {
  const g = GLYPH[state];
  return <Icon name={g.icon} className={g.cls} label={t(g.key)} />;
}
