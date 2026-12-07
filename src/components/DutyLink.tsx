import { t } from 'i18next';
import { Link } from 'react-router';
import { Icon } from './Icon';

/** "On duty: <name>" with a chevron. It opens the picker to change the officer. */
export function DutyLink({ name }: { name: string }) {
  const label = t('duty.onDuty', { name });
  return (
    <Link to="/duty" className="app-duty" aria-label={label} title={t('duty.changeOfficer')}>
      <span aria-hidden="true" className="app-duty__label">
        {t('duty.onDutyLabel')}
      </span>
      <strong aria-hidden="true">{name}</strong>
      <Icon name="chevron-down" size={16} />
    </Link>
  );
}
