import { t } from 'i18next';
import { Navigate, useNavigate, useParams } from 'react-router';
import { AdminPage } from '@/components/admin/AdminPage';
import { NotifyProvider } from '@/components/admin/Notify';
import { AdminNotices } from '@/components/admin/AdminNotices';
import { BusesTab } from '@/components/admin/BusesTab';
import { NamesTab } from '@/components/admin/NamesTab';
import { PasswordTab } from '@/components/admin/PasswordTab';
import { RejectedTab } from '@/components/admin/RejectedTab';
import { VehiclesTab } from '@/components/admin/VehiclesTab';
import { TICKET_ENTRIES_ENABLED } from '@/config/features';
import { SegmentedControl } from '@/components/SegmentedControl';

type Tab = 'buses' | 'vehicles' | 'officers' | 'rejected' | 'password';
const isTab = (v: unknown): v is Tab => (v === 'buses' && TICKET_ENTRIES_ENABLED) || v === 'vehicles' || v === 'officers' || v === 'rejected' || v === 'password';

/** Buses, vehicles, officer names, rejected uploads and the counter password (`/admin/manage/:tab`). */
export default function ManageScreen() {
  const { tab } = useParams();
  const navigate = useNavigate();
  if (!isTab(tab)) return <Navigate to={TICKET_ENTRIES_ENABLED ? '/admin/manage/buses' : '/admin/manage/vehicles'} replace />;

  return (
    <AdminPage title={t('admin.manage.title')} backTo="/admin" width="narrow">
      <div className="ds-stack">
        <AdminNotices />
      </div>
      <div className="ds-stack">
        <SegmentedControl<Tab>
          label={t('admin.tabs')}
          className={TICKET_ENTRIES_ENABLED ? 'app-seg--five' : undefined}
          segments={[
            ...(TICKET_ENTRIES_ENABLED ? [{ key: 'buses' as const, label: t('admin.manage.tabBuses') }] : []),
            { key: 'vehicles', label: t('admin.manage.tabVehicles') },
            { key: 'officers', label: t('admin.manage.tabNames') },
            { key: 'rejected', label: t('admin.manage.tabRejected') },
            { key: 'password', label: t('admin.manage.tabPassword') },
          ]}
          value={tab}
          onChange={(key) => void navigate(`/admin/manage/${key}`, { replace: true })}
        />
        <NotifyProvider>
          <div role="tabpanel" className="ds-stack">
            {tab === 'buses' && <BusesTab />}
            {tab === 'vehicles' && <VehiclesTab />}
            {tab === 'officers' && <NamesTab />}
            {tab === 'rejected' && <RejectedTab />}
            {tab === 'password' && <PasswordTab />}
          </div>
        </NotifyProvider>
      </div>
    </AdminPage>
  );
}
