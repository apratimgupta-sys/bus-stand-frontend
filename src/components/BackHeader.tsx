import { t } from 'i18next';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Icon } from './Icon';

/** White header with a Back link on the left: the entry form, the entry detail. */
export function BackHeader({ title, sub, backTo }: { title: string; sub?: ReactNode; backTo: string }) {
  return (
    <header className="ds-header ds-header--back">
      <div className="app-column app-backbar">
        <Link to={backTo} className="ds-iconbtn" aria-label={t('entry.back')}>
          <Icon name="back" size={22} strokeWidth={2} />
        </Link>
        <div className="app-backbar__text">
          <h1 className="ds-header__title">{title}</h1>
          {sub && <span className="ds-header__sub">{sub}</span>}
        </div>
      </div>
    </header>
  );
}
