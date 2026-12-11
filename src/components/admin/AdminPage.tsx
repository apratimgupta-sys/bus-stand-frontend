import type { ReactNode } from 'react';
import { AdminHeader } from './AdminHeader';

/** How wide the body runs: `wide` (content-max: the Daily record) or `narrow` (1.5 × form-max: Manage, Settings, a correction). */
export type AdminWidth = 'wide' | 'narrow';

/**
 * The one layout of every admin screen (design system Page): the dark AdminHeader, then the body in the same
 * container, so header and content share their left edge (and on wide pages the right one too). Blocks in the body
 * are spaced by the page rhythm (`ds-page__body`); `header` goes under the title (the Daily record's date).
 */
export function AdminPage({
  title,
  subtitle,
  backTo,
  actions,
  header,
  width = 'wide',
  children,
}: {
  title: string;
  subtitle?: string;
  backTo?: string;
  actions?: ReactNode;
  header?: ReactNode;
  width?: AdminWidth;
  children: ReactNode;
}) {
  return (
    <main className="ds-root ds-page">
      <AdminHeader title={title} subtitle={subtitle} backTo={backTo} actions={actions}>
        {header}
      </AdminHeader>
      <div className={width === 'narrow' ? 'ds-container ds-page__body ds-page__body--narrow' : 'ds-container ds-page__body'}>{children}</div>
    </main>
  );
}
