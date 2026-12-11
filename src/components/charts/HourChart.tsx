import { t } from 'i18next';
import { BandChart, type Series } from './BandChart';
import { ChartTable } from './ChartTable';
import { full, type ValueFormat } from './format';

export interface HourPoint {
  hour: number;
  value: number;
}

export interface HourChartProps {
  /** Up to 24 hours (0–23); missing hours count as 0. */
  data: HourPoint[];
  valueLabel: string;
  /** Default 'count' (passes). */
  format?: ValueFormat;
  onSelect?: (hour: number) => void;
  ariaLabel?: string;
  emptyText?: string;
  height?: number;
}

const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hh = (h: number) => `${String(h).padStart(2, '0')}:00`;
/** "10:00 to 11:00". */
export const hourRange = (h: number) => t('chart.hourRange', { from: hh(h), to: hh(h + 1) });

const byHour = (data: HourPoint[]) => {
  const m = new Map(data.map((d) => [d.hour, d.value]));
  return HOURS.map((h) => m.get(h) ?? 0);
};

/** Busy hours: a column per hour of the day, 0–23. Labels thin to every 2nd / 3rd / 6th hour as space runs out. */
export function HourChart({ data, valueLabel, format = 'count', onSelect, ariaLabel, emptyText, height }: HourChartProps) {
  const values = byHour(data);
  const titles = HOURS.map(hourRange);
  const s: Series = { values, valueLabel, format, variant: 'bars', height };
  const summary = () => {
    const hi = values.indexOf(Math.max(...values));
    return t('chart.summaryHour', { name: valueLabel, maxLabel: titles[hi], max: full(format, values[hi] ?? 0) });
  };
  return (
    <BandChart
      labels={data.length === 0 ? [] : HOURS.map(String)}
      titles={titles}
      series={[s]}
      onSelect={onSelect}
      ariaLabel={ariaLabel}
      emptyText={emptyText}
      panelTitles={false}
      labelSlot={{ wide: 22, narrow: 28 }}
      labelSteps={[1, 2, 3, 4, 6, 12]}
      summary={summary}
    />
  );
}

/** The table view of HourChart: 24 rows. */
export function HourTable({ data, valueLabel, format = 'count' }: { data: HourPoint[]; valueLabel: string; format?: ValueFormat }) {
  const values = byHour(data);
  return <ChartTable columns={[{ header: t('chart.hour') }, { header: valueLabel, numeric: true }]} rows={HOURS.map((h) => [hourRange(h), full(format, values[h] ?? 0)])} />;
}
