import { t } from 'i18next';
import { Navigate, useNavigate, useParams } from 'react-router';
import { AdminHeader } from '@/components/admin/AdminHeader';
import { AdminNotices } from '@/components/admin/AdminNotices';
import { BusesTab } from '@/components/admin/BusesTab';
import { NamesTab } from '@/components/admin/NamesTab';
import { PasswordTab } from '@/components/admin/PasswordTab';
import { RejectedTab } from '@/components/admin/RejectedTab';
import { VehiclesTab } from '@/components/admin/VehiclesTab';
import { SegmentedControl } from '@/components/SegmentedControl';

type Tab = 'buses' | 'vehicles' | 'officers' | 'rejected' | 'password';
const isTab = (v: unknown): v is Tab => v === 'buses' || v === 'vehicles' || v === 'officers' || v === 'rejected' || v === 'password';

/** Buses, vehicles, officer names, rejected uploads and the counter password (`/admin/manage/:tab`). */
export default function ManageScreen() {
  const { tab } = useParams();
  const navigate = useNavigate();
  if (!isTab(tab)) return <Navigate to="/admin/manage/buses" replace />;

  return (
    <main className="ds-root app-screen">
      <AdminHeader title={t('admin.manage.title')} backTo="/admin" />
      <div className="app-wide app-body app-grow">
        <AdminNotices />
        <SegmentedControl<Tab>
          label={t('admin.tabs')}
          segments={[
            { key: 'buses', label: t('admin.manage.tabBuses') },
            { key: 'vehicles', label: t('admin.manage.tabVehicles') },
            { key: 'officers', label: t('admin.manage.tabNames') },
            { key: 'rejected', label: t('admin.manage.tabRejected') },
            { key: 'password', label: t('admin.manage.tabPassword') },
          ]}
          value={tab}
          onChange={(key) => void navigate(`/admin/manage/${key}`, { replace: true })}
        />
        <div role="tabpanel" className="app-manage app-stack">
          {tab === 'buses' && <BusesTab />}
          {tab === 'vehicles' && <VehiclesTab />}
          {tab === 'officers' && <NamesTab />}
          {tab === 'rejected' && <RejectedTab />}
          {tab === 'password' && <PasswordTab />}
        </div>
      </div>
    </main>
  );
}
