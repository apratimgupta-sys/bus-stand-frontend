import { t } from 'i18next';
import { ChartEmpty } from './ChartEmpty';
import { ChartTooltip } from './ChartTooltip';
import { fitChars, full, isDevanagari, labelWidth, tick, truncate, type ValueFormat } from './format';
import { band, linear, niceTicks } from './scale';
import { FALLBACK_WIDTH, useSize } from './useSize';
import { useMarks } from './useMarks';

/** One measure over the shared x buckets: ₹ bars, or a passes line. */
export interface Series {
  values: number[];
  valueLabel: string;
  format: ValueFormat;
  variant: 'bars' | 'line';
  /** Panel height in px; default 200 for bars, 100 for a line. */
  height?: number;
}

export interface BandChartProps {
  /** Axis labels, one per bucket. */
  labels: string[];
  /** Full bucket names for the tooltip, names and summary (default: the labels). */
  titles?: string[];
  /** One panel per series, stacked top to bottom, all on the same x buckets. */
  series: Series[];
  onSelect?: (index: number) => void;
  ariaLabel?: string;
  emptyText?: string;
  /** Name each panel (needed when there are two or more, so each axis has its unit). */
  panelTitles: boolean;
  /** Px one x label needs: wide, and below 480px. */
  labelSlot: { wide: number; narrow: number };
  /** Allowed label intervals (e.g. divisors of 24 for hours); default any whole number. */
  labelSteps?: number[];
  summary: () => string;
}

/** Layout shared by every panel, so stacked panels have the same plot left/right edges and the same buckets. */
export const PLOT_LEFT = 48;
export const PLOT_RIGHT = 8;
/** Between an amount on the axis and the plot. */
const TICK_GAP = 8;
const PANEL_TOP = 8;
const PANEL_TITLE = 20;
const PANEL_GAP = 16;
const XLABELS = 24;
const NARROW = 480;
const TICK_CHAR = 6.5; // average px per character of a 12px tick

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Top of a mark: never below the baseline, and at least MIN_MARK above it for any value over 0 (1 pass shows). */
const MIN_MARK = 2;
const markTop = (v: number, y: number, base: number) => (v > 0 ? Math.min(y, base - MIN_MARK) : base);

/** Column path: square on the baseline, 4px rounded at the data end. */
function columnPath(x: number, w: number, top: number, base: number): string {
  const r = Math.min(4, w / 2, base - top);
  return `M${r1(x)},${r1(base)} V${r1(top + r)} a${r1(r)},${r1(r)} 0 0 1 ${r1(r)},${r1(-r)} H${r1(x + w - r)} a${r1(r)},${r1(r)} 0 0 1 ${r1(r)},${r1(r)} V${r1(base)} Z`;
}

/** Stacks the panels top to bottom: each gets its own y scale and ticks; all share the x band. */
function layoutPanels(series: Series[], titled: boolean, narrow: boolean) {
  let cursor = 0;
  return series.map((s) => {
    const panelTop = cursor;
    const h = s.height ?? (s.variant === 'bars' ? 200 : 100);
    const top = panelTop + (titled ? PANEL_TITLE : 0) + PANEL_TOP;
    const base = panelTop + h;
    cursor = base + PANEL_GAP;
    const max = Math.max(0, ...s.values);
    const count = Math.max(1, Math.min(narrow ? 3 : 4, Math.floor((base - top) / 36)));
    const ticks = niceTicks(max, count);
    const y = linear([0, ticks.at(-1) || 1], [base, top]);
    return { s, panelTop, top, base, ticks, y };
  });
}

/**
 * Vertical-band chart: one or more panels (bars or a line with points) over the same x buckets, drawn in ONE svg
 * with one band scale, so the buckets line up by construction. One x axis (labels under the last panel), one
 * tooltip listing every series at the bucket, one focusable column per bucket.
 */
export function BandChart(p: BandChartProps) {
  const { labels, series, onSelect } = p;
  const titles = p.titles ?? labels;
  const n = labels.length;
  const { ref, width: measured } = useSize();
  const { active, markProps } = useMarks(n, onSelect);
  if (n === 0 || series.length === 0) return <ChartEmpty text={p.emptyText} />;

  const W = measured > 0 ? measured : FALLBACK_WIDTH;
  const narrow = W < NARROW;
  const panels = layoutPanels(series, p.panelTitles, narrow);
  // PLOT_LEFT is sized for English amounts (₹12.5K). Hindi ones (₹12.5 हज़ार) are wider and get the room they need.
  const tickWidths = panels.flatMap((pn) => pn.ticks.map((v) => tick(pn.s.format, v))).filter(isDevanagari).map((l) => labelWidth(l, TICK_CHAR));
  const left = Math.max(PLOT_LEFT, Math.ceil(Math.max(0, ...tickWidths)) + TICK_GAP);
  const x = band(n, [left, W - PLOT_RIGHT], 0.3);
  const barW = Math.max(1, Math.min(24, x.bandwidth));
  // Dots closer than this merge into a dashed-looking line: draw the line alone; the column still takes hover/focus.
  const showPoints = x.step >= 14;

  const first = panels[0]!;
  const last = panels.at(-1)!;
  const H = last.base + XLABELS;

  // Thin the x labels to what fits; truncate the ones that still don't.
  // The slots are sized for English dates; a Hindi month is wider, so it asks for its own width and neighbours never touch.
  const slot = Math.max(narrow ? p.labelSlot.narrow : p.labelSlot.wide, ...labels.filter(isDevanagari).map((l) => labelWidth(l, TICK_CHAR) + 8));
  const minEvery = Math.max(1, Math.ceil(slot / Math.max(x.step, 1)));
  const every = p.labelSteps?.find((k) => k >= minEvery) ?? minEvery;

  const valuesAt = (i: number) =>
    series.map((s) => t('chart.valueName', { value: full(s.format, s.values[i] ?? 0), name: s.valueLabel })).join(', ');

  const tip =
    active === null
      ? null
      : (() => {
          const cx = x.center(active);
          const right = cx < W / 2;
          return {
            title: titles[active] ?? '',
            x: right ? cx + x.step / 2 + 4 : cx - x.step / 2 - 4,
            side: right ? ('right' as const) : ('left' as const),
            rows: series.map((s) => ({
              value: full(s.format, s.values[active] ?? 0),
              name: s.valueLabel,
              swatch: s.variant === 'line' ? 'ds-chart__swatch ds-chart__swatch--line' : 'ds-chart__swatch',
            })),
          };
        })();

  return (
    <div className="ds-chart" ref={ref}>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="group" aria-label={p.ariaLabel ?? p.summary()}>
        <g aria-hidden="true">
          {panels.map((pn, pi) => (
            <g key={pi}>
              {p.panelTitles && (
                <text className="ds-chart__tick ds-chart__panel-title" x={0} y={pn.panelTop + 12}>
                  {pn.s.valueLabel}
                </text>
              )}
              {pn.ticks.slice(1).map((v) => (
                <line key={v} className="ds-chart__grid" x1={left} x2={W - PLOT_RIGHT} y1={r1(pn.y(v))} y2={r1(pn.y(v))} />
              ))}
              <line className="ds-chart__axis" x1={left} x2={W - PLOT_RIGHT} y1={pn.base} y2={pn.base} />
              {pn.ticks.map((v) => (
                <text key={v} className="ds-chart__tick" x={left - TICK_GAP} y={r1(pn.y(v) + 4)} textAnchor="end">
                  {tick(pn.s.format, v)}
                </text>
              ))}
              {pn.s.variant === 'line' && n > 1 && (
                <path
                  className="ds-chart__line"
                  d={pn.s.values.map((v, i) => `${i === 0 ? 'M' : 'L'}${r1(x.center(i))},${r1(Math.min(pn.y(v), pn.base))}`).join(' ')}
                />
              )}
            </g>
          ))}
          {labels.map((l, i) => {
            if (i % every !== 0) return null;
            const shown = truncate(l, Math.max(3, fitChars(l, x.step * every - 4, TICK_CHAR)));
            // On a phone half of a long Hindi date can be wider than half of the last column: keep it inside the chart.
            const cx = isDevanagari(shown) ? Math.min(x.center(i), W - labelWidth(shown, TICK_CHAR) / 2) : x.center(i);
            return (
              <text key={i} data-xlabel="" className="ds-chart__tick" x={r1(cx)} y={last.base + 18} textAnchor="middle">
                {shown}
                {shown !== l && <title>{l}</title>}
              </text>
            );
          })}
        </g>
        {labels.map((_, i) => (
          <g key={i} className="ds-chart__mark" {...markProps(i, t('chart.mark', { label: titles[i] ?? '', values: valuesAt(i) }))}>
            <rect className="ds-chart__hit" x={r1(left + i * x.step)} y={first.top} width={r1(x.step)} height={last.base - first.top} rx={4} />
            {panels.map((pn, pi) => {
              const v = pn.s.values[i] ?? 0;
              const cx = x.center(i);
              const top = markTop(v, pn.y(v), pn.base);
              return pn.s.variant === 'bars' ? (
                <path key={pi} className="ds-chart__bar" data-cx={cx} data-top={r1(top)} data-base={pn.base} d={columnPath(cx - barW / 2, barW, top, pn.base)} />
              ) : !showPoints ? null : (
                <circle key={pi} className="ds-chart__point" cx={cx} cy={r1(Math.min(pn.y(v), pn.base))} r={4} />
              );
            })}
          </g>
        ))}
      </svg>
      {tip && <ChartTooltip title={tip.title} rows={tip.rows} x={r1(tip.x)} y={first.top} side={tip.side} />}
    </div>
  );
}

/** The x-range summary of a series for the chart's accessible name: range, highest and lowest bucket. */
export function seriesSummary(titles: string[], s: Pick<Series, 'values' | 'valueLabel' | 'format'>): string {
  let hi = 0;
  let lo = 0;
  s.values.forEach((v, i) => {
    if (v > (s.values[hi] ?? 0)) hi = i;
    if (v < (s.values[lo] ?? 0)) lo = i;
  });
  return t('chart.summaryTime', {
    name: s.valueLabel,
    from: titles[0] ?? '',
    to: titles.at(-1) ?? '',
    maxLabel: titles[hi] ?? '',
    max: full(s.format, s.values[hi] ?? 0),
    minLabel: titles[lo] ?? '',
    min: full(s.format, s.values[lo] ?? 0),
  });
}
