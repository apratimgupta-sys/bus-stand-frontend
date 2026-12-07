import { t } from 'i18next';
import { useCallback } from 'react';
import { Link } from 'react-router';
import { Icon } from '@/components/Icon';
import { useAdminLoad, useAdminRepo } from '@/state/useAdmin';

/** Red banner when uploads were rejected on this IST day. Quiet when there are none or the lookup fails. */
export function RejectedBanner({ date }: { date: string }) {
  const repo = useAdminRepo();
  const load = useCallback(() => repo.rejectedItems({ from: date, to: date }), [repo, date]);
  const { state } = useAdminLoad(load);
  if (state.status !== 'ready' || state.data.length === 0) return null;
  return (
    <Link to="/admin/manage/rejected" className="ds-banner ds-banner--danger ds-banner--link">
      <Icon name="alert-triangle" />
      <span className="app-grow">{t('admin.rejectedBanner', { count: state.data.length })}</span>
      <Icon name="forward" />
    </Link>
  );
}
