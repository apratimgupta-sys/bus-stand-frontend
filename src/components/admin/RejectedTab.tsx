import { t } from 'i18next';
import { useCallback } from 'react';
import { dayMonthTime } from '@/core/display';
import { formatPaise } from '@/core/money';
import type { RejectedItem } from '@/repos/adminRepo';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';
import { LoadGate } from './LoadGate';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A vehicle pass: the fee charged and when, else the void reason (sync contract 7.1 payloads). */
function passLine(p: Record<string, unknown>): string | null {
  if (typeof p.feePaise === 'number') {
    const at = typeof p.deviceCreatedAt === 'string' ? new Date(p.deviceCreatedAt) : null;
    return at && !Number.isNaN(at.getTime())
      ? t('admin.rejected.passDetail', { fee: formatPaise(p.feePaise), when: dayMonthTime(at) })
      : t('admin.rejected.passFee', { fee: formatPaise(p.feePaise) });
  }
  if (typeof p.voidReason === 'string' && p.voidReason.trim()) return t('admin.rejected.voidDetail', { reason: p.voidReason.trim() });
  return null;
}

/** The registration or name in the payload, else the tickets and amount (or a pass's fee), else nothing to show. */
function detailLine(item: RejectedItem): string {
  const p = item.payload;
  if (item.kind === 'pass') return passLine(p) ?? t('admin.rejected.noDetail');
  if (typeof p.regNo === 'string') return p.regNo;
  if (typeof p.name === 'string') return p.name;
  if (typeof p.tickets === 'number' && typeof p.amountPaise === 'number') {
    return t('admin.rejected.entryDetail', { tickets: t('counter.ticketsCount', { count: p.tickets }), amount: formatPaise(p.amountPaise) });
  }
  return t('admin.rejected.noDetail');
}

function Card({ item }: { item: RejectedItem }) {
  return (
    <li className="ds-card ds-card--pad ds-stack ds-stack--sm" data-testid={`rejected-${item.id}`}>
      <div className="ds-section__head">
        <span className="ds-section__title">{t(`admin.rejected.title${cap(item.kind)}${cap(item.op)}`, { defaultValue: t('admin.rejected.titleOther') })}</span>
        <span className="ds-flag ds-flag--danger">{t(`admin.rejected.code.${item.code}`, { defaultValue: t('admin.rejected.codeOther') })}</span>
      </div>
      <span>
        <span>{detailLine(item)}</span> <span className="ds-field__hint">{item.code}</span>
      </span>
      {item.kind === 'pass' && item.op === 'create' && <span className="ds-field__hint">{t('admin.rejected.passNotCounted')}</span>}
      <span className="ds-field__hint">{t('admin.rejected.deviceLine', { when: dayMonthTime(new Date(item.at)), device: item.deviceId.slice(-4) })}</span>
    </li>
  );
}

/** Uploads the server refused. The device kept a copy; the admin enters them by hand. */
export function RejectedTab() {
  const repo = useAdminRepo();
  const load = useCallback(() => repo.rejectedItems(), [repo]);
  const { state, reload } = useAdminLoad(load);
  return (
    <div className="ds-stack">
      <p className="app-banner-text">{t('admin.rejected.intro')}</p>
      <LoadGate state={state} onRetry={reload}>
        {(items) =>
          items.length === 0 ? (
            <div className="ds-empty">
              <p className="ds-empty__body">{t('admin.rejected.empty')}</p>
            </div>
          ) : (
            <ul className="app-plain ds-stack">
              {items.map((i) => (
                <Card key={i.id} item={i} />
              ))}
            </ul>
          )
        }
      </LoadGate>
    </div>
  );
}
