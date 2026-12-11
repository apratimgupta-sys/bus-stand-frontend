import { t } from 'i18next';
import { useId, useState, type ReactNode } from 'react';
import { ChartEmpty } from './ChartEmpty';

export interface ChartCardProps {
  /** Names what is plotted ("Collection over time"). */
  title: string;
  /** The same numbers as a table (HBarTable, HourTable, TimeTable, SmallMultiplesTable). */
  table: ReactNode;
  /** The chart. */
  children: ReactNode;
  /** No data in the range: show emptyText instead of the chart and its toggle. */
  empty?: boolean;
  emptyText?: string;
  /** New figures are loading: the old chart stays and is dimmed (no skeleton, no layout jump). */
  dim?: boolean;
}

/** The frame of one chart: title, a "Show as table" toggle, the chart (or its table) and an empty state. */
export function ChartCard({ title, table, children, empty = false, emptyText, dim = false }: ChartCardProps) {
  const [asTable, setAsTable] = useState(false);
  const titleId = useId();
  return (
    <section className={dim ? 'ds-chartcard ds-chartcard--loading' : 'ds-chartcard'} aria-labelledby={titleId} aria-busy={dim || undefined}>
      <div className="ds-chartcard__head">
        <h3 className="ds-chartcard__title" id={titleId}>
          {title}
        </h3>
        {!empty && (
          <button type="button" className="ds-chartcard__toggle" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
            {asTable ? t('chart.showChart') : t('chart.showTable')}
          </button>
        )}
      </div>
      <div className="ds-chartcard__body">{empty ? <ChartEmpty text={emptyText} /> : asTable ? table : children}</div>
    </section>
  );
}
