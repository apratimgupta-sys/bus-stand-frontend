export interface ChartColumn {
  header: string;
  /** Right-aligned, tabular (numbers). */
  numeric?: boolean;
}

/** The "Show as table" view of a chart: the same numbers, in full, in a compact design-system table. */
export function ChartTable({ columns, rows, label }: { columns: ChartColumn[]; rows: string[][]; label?: string }) {
  return (
    <div className="ds-table-wrap">
      <table className="ds-table ds-table--compact" aria-label={label}>
        <thead>
          <tr>
            {columns.map((c, i) => (
              <th key={i} scope="col" className={c.numeric ? 'ds-num-col' : undefined}>
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri}>
              {r.map((cell, ci) =>
                ci === 0 ? (
                  <td key={ci}>{cell}</td>
                ) : (
                  <td key={ci} className={columns[ci]?.numeric ? 'ds-num-col' : undefined}>
                    {cell}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
