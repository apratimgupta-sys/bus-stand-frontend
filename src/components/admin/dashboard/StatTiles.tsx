import { t } from 'i18next';
import type { ReactNode } from 'react';
import { dayMonth, formatCount } from '@/core/display';
import type { DashboardResponse } from '@/admin/dashboard/dashboardApi';
import { pct, rupeesFull, type Direction } from '@/components/charts/format';

/** Short, excess or settled, in words (the Deposits table says it the same way). */
function difference(paise: number): string {
  if (paise < 0) return t('admin.dashboard.tables.short', { amount: rupeesFull(-paise) });
  if (paise > 0) return t('admin.dashboard.tables.excess', { amount: rupeesFull(paise) });
  return t('admin.dashboard.tables.settled');
}

/** A date that stays on one line in a narrow tile (no-break spaces). */
const whole = (date: string): string => date.replaceAll(' ', '\u00a0');

const GLYPH: Record<Direction, string> = { up: '▲', down: '▼', flat: '' };

/** The change against the previous period: a glyph and a number, never colour alone ("—" when there is nothing to compare). */
function Delta({ curr, prev }: { curr: number; prev: number | null }) {
  const change = prev === null ? { text: '—', dir: 'flat' as const } : pct(curr, prev);
  const figure = change.text.replace(/^[+−]/, '');
  const label =
    change.text === '—' ? t('admin.dashboard.tiles.none') : change.dir === 'flat' ? t('admin.dashboard.tiles.flat') : t(`admin.dashboard.tiles.${change.dir}`, { pct: figure });
  return (
    <span className={`ds-stat__delta ds-stat__delta--${change.dir}`} role="img" aria-label={label}>
      <span aria-hidden="true">{GLYPH[change.dir]}</span>
      <span aria-hidden="true">{figure}</span>
    </span>
  );
}

function Tile({ label, value, delta, notes }: { label: string; value: string; delta: ReactNode; notes: string[] }) {
  return (
    <div className="ds-stat ds-stat--tile">
      <span className="ds-stat__label">{label}</span>
      <span className="ds-stat__value">{value}</span>
      {delta}
      {notes.map((n) => (
        <span key={n} className="ds-stat__note">
          {n}
        </span>
      ))}
    </div>
  );
}

function SkeletonTile({ label }: { label: string }) {
  return (
    <div className="ds-stat ds-stat--tile">
      <span className="ds-stat__label">{label}</span>
      <span className="ds-skeleton ds-skeleton--value" />
      <span className="ds-skeleton ds-skeleton--short" />
    </div>
  );
}

/**
 * Collection, Passes, Deposited and Short / excess, each with its change against the previous period. `data` null: skeletons.
 * `dim` keeps the figures of the old filter on screen while the new ones load. `tickets` adds the Tickets figure and the Expected cash.
 */
export function StatTiles({ data, dim, depositsIgnoreFilters, tickets }: { data: DashboardResponse | null; dim: boolean; depositsIgnoreFilters: boolean; tickets: boolean }) {
  const d = (k: string) => t(`admin.dashboard.tiles.${k}`);
  if (!data) {
    return (
      <div className="ds-stats ds-stats--tiles" aria-hidden="true">
        {['collection', 'passes', 'deposited', 'difference'].map((k) => (
          <SkeletonTile key={k} label={d(k)} />
        ))}
      </div>
    );
  }
  const { kpis: k, previousKpis: p, previous } = data;
  const prev = (v: number): number | null => (previous ? v : null);
  const vs = previous ? t('admin.dashboard.tiles.vs', { from: whole(dayMonth(previous.from)), to: whole(dayMonth(previous.to)) }) : null;
  const showTickets = tickets && data.ticketsIncluded;
  const depositNote = depositsIgnoreFilters ? [d('depositsIgnore')] : [];
  return (
    <div className={dim ? 'ds-stats ds-stats--tiles ds-stats--loading' : 'ds-stats ds-stats--tiles'} aria-busy={dim || undefined}>
      <Tile
        label={d('collection')}
        value={rupeesFull(k.collectionPaise)}
        delta={<Delta curr={k.collectionPaise} prev={prev(p.collectionPaise)} />}
        notes={[...(vs ? [vs] : []), ...(showTickets ? [t('admin.dashboard.tiles.tickets', { amount: rupeesFull(k.ticketsPaise) })] : [])]}
      />
      <Tile
        label={d('passes')}
        value={formatCount(k.passes)}
        delta={<Delta curr={k.passes} prev={prev(p.passes)} />}
        notes={vs ? [vs] : []}
      />
      <Tile
        label={d('deposited')}
        value={rupeesFull(k.depositedPaise)}
        delta={<Delta curr={k.depositedPaise} prev={prev(p.depositedPaise)} />}
        notes={[...(showTickets ? [t('admin.dashboard.tiles.expected', { amount: rupeesFull(k.expectedPaise) })] : []), ...depositNote]}
      />
      <Tile
        label={d('difference')}
        value={difference(k.differencePaise)}
        delta={null}
        notes={[previous ? t('admin.dashboard.tiles.lastPeriod', { value: difference(p.differencePaise) }) : '—', ...(k.shiftsNotDeposited > 0 ? [t('admin.dashboard.tiles.notDeposited', { count: k.shiftsNotDeposited })] : []), ...depositNote]}
      />
    </div>
  );
}
