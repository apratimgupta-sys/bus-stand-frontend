import type { ReactNode } from 'react';

/** White header of a counter screen. Spans the window; its content keeps the centred column on desktop. */
export function ScreenHeader({ title, badge, children }: { title: string; badge?: ReactNode; children?: ReactNode }) {
  return (
    <header className="ds-header">
      <div className="app-column app-stack">
        <div className="ds-header__bar">
          <h1 className="ds-header__title">{title}</h1>
          {badge}
        </div>
        {children}
      </div>
    </header>
  );
}
