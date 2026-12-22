import { t } from 'i18next';
import { ChartEmpty } from './ChartEmpty';
import { ChartTable } from './ChartTable';
import { ChartTooltip } from './ChartTooltip';
import { fitChars, full, truncate, type ValueFormat } from './format';
import { linear } from './scale';
import { FALLBACK_WIDTH, useSize } from './useSize';
import { useMarks } from './useMarks';

/** Categorical colour slot. Colour follows the entity, never its rank: Bus (interstate) is always 1, and so on. */
export type ChartCat = 1 | 2 | 3 | 4 | 5 | 6 | 'other';

export interface HBarDatum {
  label: string;
  value: number;
  /** A second line for the tooltip and table, e.g. "1,224 passes". */
  sub?: string;
  /** What the table shows for `sub` when its column heading already names it, e.g. "1,224". */
  subValue?: string;
  /** The entity's categorical colour; 'other' (a seventh or later, folded) is muted. Default: accent. */
  cat?: ChartCat;
}

export interface HBarChartProps {
  data: HBarDatum[];
  valueLabel: string;
  /** Default 'rupees'. */
  format?: ValueFormat;
  onSelect?: (index: number) => void;
  ariaLabel?: string;
  emptyText?: string;
}

const CAT_BAR = ['ds-chart__cat-1', 'ds-chart__cat-2', 'ds-chart__cat-3', 'ds-chart__cat-4', 'ds-chart__cat-5', 'ds-chart__cat-6'];
const catClass = (cat?: ChartCat) => (cat === 'other' ? 'ds-chart__bar--muted' : cat ? CAT_BAR[cat - 1] : undefined);
const barClass = (cat?: ChartCat) => ['ds-chart__bar', catClass(cat)].filter(Boolean).join(' ');
const swatchClass = (cat?: ChartCat) =>
  ['ds-chart__swatch', cat === 'other' ? 'ds-chart__swatch--muted' : cat ? CAT_BAR[cat - 1] : undefined].filter(Boolean).join(' ');

const NARROW = 480;
const LABEL_CHAR = 7; // average px per character of a 13px label
const BAR = 20;
/** Names above the bars start this far right of the axis line, so it never crosses their first letter. */
const NAME_INSET = 8;
const r1 = (n: number) => Math.round(n * 10) / 10;

/** Bar path: square on the baseline (left), 4px rounded at the data end (right). */
function barPath(x0: number, x1: number, y: number, h: number): string {
  const r = Math.min(4, h / 2, x1 - x0);
  return `M${r1(x0)},${r1(y)} H${r1(x1 - r)} a${r1(r)},${r1(r)} 0 0 1 ${r1(r)},${r1(r)} V${r1(y + h - r)} a${r1(r)},${r1(r)} 0 0 1 ${r1(-r)},${r1(r)} H${r1(x0)} Z`;
}

/**
 * Horizontal bars, one per category (By vehicle type). Wide: names in a column left of the bars. Below 480px:
 * names above the bars, which then run the full width. The value sits at each bar's tip when there are six or
 * fewer bars; otherwise the tooltip and table carry it.
 */
export function HBarChart({ data, valueLabel, format = 'rupees', onSelect, ariaLabel, emptyText }: HBarChartProps) {
  const { ref, width: measured } = useSize();
  const { active, markProps } = useMarks(data.length, onSelect);
  if (data.length === 0) return <ChartEmpty text={emptyText} />;

  const W = measured > 0 ? measured : FALLBACK_WIDTH;
  const narrow = W < NARROW;
  const rowH = narrow ? 48 : 36;
  const labelW = narrow ? 0 : Math.min(160, Math.round(W * 0.3));
  const x0 = labelW;
  const showValues = data.length <= 6;
  const valueW = showValues ? 88 : 8;
  const max = Math.max(0, ...data.map((d) => d.value));
  const xs = linear([0, max || 1], [x0, W - valueW]);
  const labelX = narrow ? NAME_INSET : 0;
  const labelPx = narrow ? W - valueW - NAME_INSET : labelW - 12;
  const H = data.length * rowH;

  const rows = data.map((d, i) => {
    const top = i * rowH;
    const barY = narrow ? top + 22 : top + (rowH - BAR) / 2;
    // Any value over 0 draws at least 2px, so a 1-pass bar is visible.
    const end = d.value > 0 ? Math.max(xs(d.value), x0 + 2) : x0;
    return { d, top, barY, end, labelY: narrow ? top + 15 : barY + BAR / 2 + 4.5 };
  });

  const name = (d: HBarDatum) => t('chart.valueName', { value: full(format, d.value), name: valueLabel }) + (d.sub ? `, ${d.sub}` : '');
  const summary = t('chart.summaryList', { name: valueLabel, list: data.map((d) => `${d.label} ${full(format, d.value)}`).join(', ') });

  const a = active === null ? null : rows[active];
  return (
    <div className="ds-chart" ref={ref}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={ariaLabel ?? summary}>
        <g aria-hidden="true">
          <line className="ds-chart__axis" x1={x0} x2={x0} y1={0} y2={H} />
          {rows.map(({ d, labelY, barY, end }, i) => {
            const shown = truncate(d.label, Math.max(3, fitChars(d.label, labelPx, LABEL_CHAR)));
            return (
              <g key={i}>
                <text className="ds-chart__label" x={labelX} y={r1(labelY)}>
                  {shown}
                  {shown !== d.label && <title>{d.label}</title>}
                </text>
                {showValues && (
                  <text className="ds-chart__value" x={r1(end + 8)} y={r1(barY + BAR / 2 + 4.5)}>
                    {full(format, d.value)}
                  </text>
                )}
              </g>
            );
          })}
        </g>
        {rows.map(({ d, top, barY, end }, i) => (
          <g key={i} className="ds-chart__mark" {...markProps(i, t('chart.mark', { label: d.label, values: name(d) }))}>
            <rect className="ds-chart__hit" x={0} y={top} width={W} height={rowH} rx={4} />
            <path className={barClass(d.cat)} data-x={x0} data-y={barY} data-end={r1(end)} d={barPath(x0, end, barY, BAR)} />
          </g>
        ))}
      </svg>
      {a && (
        <ChartTooltip
          title={a.d.label}
          rows={[
            { value: full(format, a.d.value), name: valueLabel, swatch: swatchClass(a.d.cat) },
            ...(a.d.sub ? [{ name: a.d.sub, swatch: swatchClass(a.d.cat) }] : []),
          ]}
          x={r1(Math.min(a.end, W - 168) + 8)}
          y={r1(a.top + rowH)}
          side="right"
        />
      )}
    </div>
  );
}

/** The table view of HBarChart: name, figure in full, and the sub line (or its `subValue`) when there is one. */
export function HBarTable({
  data,
  valueLabel,
  format = 'rupees',
  categoryLabel,
  subLabel,
}: {
  data: HBarDatum[];
  valueLabel: string;
  format?: ValueFormat;
  categoryLabel?: string;
  subLabel?: string;
}) {
  const hasSub = data.some((d) => d.sub !== undefined);
  return (
    <ChartTable
      columns={[{ header: categoryLabel ?? t('chart.category') }, { header: valueLabel, numeric: true }, ...(hasSub ? [{ header: subLabel ?? '', numeric: true }] : [])]}
      rows={data.map((d) => [d.label, full(format, d.value), ...(hasSub ? [d.subValue ?? d.sub ?? ''] : [])])}
    />
  );
}
