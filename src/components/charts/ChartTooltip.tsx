export interface TooltipRow {
  /** The full figure, shown first in bold (₹52,150). Leave out for a text-only row. */
  value?: string;
  /** The series name, or a note such as "1,224 passes". */
  name: string;
  /** Swatch classes: 'ds-chart__swatch' for a bar, plus '--line' for a line, a cat-N class for a category. */
  swatch: string;
}

/**
 * The one tooltip of a chart: the bucket, then a row per series. Placed beside the active mark: its left edge at
 * x, or (side 'left') its right edge at x; its top at y. Text is set by React (textContent), never as HTML.
 */
export function ChartTooltip({ title, rows, x, y, side }: { title: string; rows: TooltipRow[]; x: number; y: number; side: 'left' | 'right' }) {
  return (
    <div className="ds-chart__tooltip" role="tooltip" style={{ left: x, top: y, transform: side === 'left' ? 'translateX(-100%)' : undefined }}>
      <span className="ds-chart__tooltip-title">{title}</span>
      {rows.map((r, i) => (
        <div className="ds-chart__tooltip-row" key={i}>
          <span className={r.swatch} />
          {r.value !== undefined && <b>{r.value}</b>}
          <span>{r.name}</span>
        </div>
      ))}
    </div>
  );
}
