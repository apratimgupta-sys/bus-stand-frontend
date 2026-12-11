import { t } from 'i18next';
import { BandChart, seriesSummary, type Series } from './BandChart';
import { ChartTable } from './ChartTable';
import { full, type ValueFormat } from './format';

export type { Series } from './BandChart';

export interface TimePoint {
  label: string;
  value: number;
}

export interface TimeChartProps {
  data: TimePoint[];
  valueLabel: string;
  format: ValueFormat;
  /** Height in px; default 200 for bars, 100 for a line. */
  height?: number;
  variant: 'bars' | 'line';
  onSelect?: (index: number) => void;
  ariaLabel?: string;
  emptyText?: string;
}

const DATE_SLOT = { wide: 44, narrow: 56 };

/** One measure over time: bars (₹ per bucket, accent) or a line with points (passes, ink). One y axis. */
export function TimeChart({ data, valueLabel, format, height, variant, onSelect, ariaLabel, emptyText }: TimeChartProps) {
  const labels = data.map((d) => d.label);
  const s: Series = { values: data.map((d) => d.value), valueLabel, format, variant, height };
  return (
    <BandChart
      labels={labels}
      series={[s]}
      onSelect={onSelect}
      ariaLabel={ariaLabel}
      emptyText={emptyText}
      panelTitles={false}
      labelSlot={DATE_SLOT}
      summary={() => seriesSummary(labels, s)}
    />
  );
}

export interface SmallMultiplesProps {
  /** The shared x buckets. */
  labels: string[];
  /** One stacked chart per measure, top to bottom, each with its own axis (e.g. ₹ bars, then a shorter passes line). */
  series: Series[];
  onSelect?: (index: number) => void;
  ariaLabel?: string;
  emptyText?: string;
}

/**
 * Two (or more) measures over the same x buckets as stacked charts, never a dual axis: one svg, one band scale and
 * the same plot left/right edges for every panel, one x axis under the last, one tooltip listing every measure.
 * Put it in one ChartCard with a SmallMultiplesTable, so one "Show as table" covers both.
 */
export function SmallMultiples({ labels, series, onSelect, ariaLabel, emptyText }: SmallMultiplesProps) {
  return (
    <BandChart
      labels={labels}
      series={series}
      onSelect={onSelect}
      ariaLabel={ariaLabel}
      emptyText={emptyText}
      panelTitles={series.length > 1}
      labelSlot={DATE_SLOT}
      summary={() => series.map((s) => seriesSummary(labels, s)).join(' ')}
    />
  );
}

/** The table view of SmallMultiples: a row per bucket, a column per measure, figures in full. */
export function SmallMultiplesTable({ labels, series, labelHeader }: { labels: string[]; series: Pick<Series, 'values' | 'valueLabel' | 'format'>[]; labelHeader?: string }) {
  return (
    <ChartTable
      columns={[{ header: labelHeader ?? t('chart.period') }, ...series.map((s) => ({ header: s.valueLabel, numeric: true }))]}
      rows={labels.map((l, i) => [l, ...series.map((s) => full(s.format, s.values[i] ?? 0))])}
    />
  );
}

/** The table view of a TimeChart. */
export function TimeTable({ data, valueLabel, format, labelHeader }: { data: TimePoint[]; valueLabel: string; format: ValueFormat; labelHeader?: string }) {
  return <SmallMultiplesTable labels={data.map((d) => d.label)} series={[{ values: data.map((d) => d.value), valueLabel, format }]} labelHeader={labelHeader} />;
}
