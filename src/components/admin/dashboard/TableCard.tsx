import { useId, type ReactNode } from 'react';

/** The frame of a table or list on the dashboard: a chart card without the "Show as table" toggle. `dim` while new figures load. */
export function TableCard({ title, aside, dim, children }: { title: string; aside?: ReactNode; dim: boolean; children: ReactNode }) {
  const id = useId();
  return (
    <section className={dim ? 'ds-chartcard ds-chartcard--loading' : 'ds-chartcard'} aria-labelledby={id} aria-busy={dim || undefined}>
      <div className="ds-chartcard__head">
        <h3 className="ds-chartcard__title" id={id}>
          {title}
        </h3>
        {aside}
      </div>
      <div className="ds-chartcard__body">{children}</div>
    </section>
  );
}
