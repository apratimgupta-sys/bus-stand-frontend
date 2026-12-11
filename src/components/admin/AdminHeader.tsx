import { t } from 'i18next';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { Icon } from '@/components/Icon';
import { TICKET_ENTRIES_ENABLED } from '@/config/features';
import { istDate, weekday } from '@/core/businessDate';
import { dayMonthYear } from '@/core/display';
import { useSessionStore } from '@/state/session';

/** The Daily record screens: the day list (`/admin?date=`), the pass list and its correction, the ticket correction. */
const isDailyRecord = (path: string): boolean => path === '/admin' || /^\/admin\/(passes|pass|entry)(\/|$)/.test(path);

/** Dashboard and Daily record, for the admin only (the counter's Settings uses this header too). The current one is marked. */
function AdminNav() {
  const admin = useSessionStore((s) => s.state === 'admin');
  const { pathname } = useLocation();
  if (!admin) return null;
  const daily = TICKET_ENTRIES_ENABLED ? `/admin?date=${istDate(new Date())}` : '/admin/passes';
  return (
    <nav className="ds-header__nav" aria-label={t('admin.dashboard.navLabel')}>
      <Link to="/admin/dashboard" className="ds-header__link" aria-current={pathname.startsWith('/admin/dashboard') ? 'page' : undefined}>
        {t('admin.dashboard.navDashboard')}
      </Link>
      <Link to={daily} className="ds-header__link" aria-current={isDailyRecord(pathname) ? 'page' : undefined}>
        {t('admin.dashboard.navDaily')}
      </Link>
    </nav>
  );
}

/**
 * Dark header of every admin screen: "Admin" overline, the title, an optional back link and actions.
 * Its content sits in the page container (`ds-container`), so it shares its edges with the body; on a phone the actions
 * wrap under the title.
 */
export function AdminHeader({
  title,
  subtitle,
  backTo,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  backTo?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="ds-header ds-header--admin">
      <div className="ds-container ds-stack">
        <div className="ds-header__bar">
          <div className="ds-header__main">
            {backTo && (
              <Link to={backTo} className="ds-iconbtn ds-iconbtn--on-dark" aria-label={t('admin.back')}>
                <Icon name="back" size={22} strokeWidth={2} />
              </Link>
            )}
            <div className="ds-header__titles">
              <span className="ds-overline">{t('admin.label')}</span>
              <h1 className="ds-header__title">{title}</h1>
              {subtitle !== undefined && <span className="ds-header__sub">{subtitle}</span>}
            </div>
          </div>
          {actions && <div className="ds-header__actions">{actions}</div>}
        </div>
        <AdminNav />
        {children}
      </div>
    </header>
  );
}

/** Previous day, "Thu, 3 Dec 2026", next day (disabled on `isToday`: the future has no record). */
export function DateRow({ date, isToday, onPrev, onNext }: { date: string; isToday: boolean; onPrev: () => void; onNext: () => void }) {
  return (
    <div className="ds-header__date" role="group" aria-label={t('admin.dateGroup')}>
      <button type="button" className="ds-iconbtn ds-iconbtn--on-dark" onClick={onPrev} aria-label={t('admin.prevDay')}>
        <Icon name="back" size={20} strokeWidth={2} />
      </button>
      <span className="ds-header__date-label" aria-live="polite">
        {t('admin.dateLabel', { dow: t(`date.dow${weekday(date)}`), date: dayMonthYear(date) })}
      </span>
      <button type="button" className="ds-iconbtn ds-iconbtn--on-dark" onClick={onNext} disabled={isToday} aria-label={t('admin.nextDay')}>
        <Icon name="forward" size={20} strokeWidth={2} />
      </button>
    </div>
  );
}
