import { t } from 'i18next';
import { Link } from 'react-router';

export type Module = 'entries' | 'pass';

/**
 * Ticket Entries | Vehicle Pass, directly under the screen header. Two links (the current one carries
 * aria-current); each module's screens keep their own state, so the switch itself holds none.
 * `to` names where each module lives: the counter's `/` and `/pass` by default, the admin's day views
 * (with the date kept) on the Daily record.
 */
export function ModuleSwitch({ current, to = { entries: '/', pass: '/pass' } }: { current: Module; to?: Record<Module, string> }) {
  const mark = (m: Module) => (m === current ? ('page' as const) : undefined);
  return (
    <nav className="ds-seg ds-seg--module" aria-label={t('pass.moduleLabel')}>
      <Link to={to.entries} className="ds-seg__item" aria-current={mark('entries')}>
        {t('pass.tabEntries')}
      </Link>
      <Link to={to.pass} className="ds-seg__item" aria-current={mark('pass')}>
        {t('pass.tabPass')}
      </Link>
    </nav>
  );
}
