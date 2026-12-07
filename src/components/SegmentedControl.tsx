export interface Segment<K extends string> {
  key: K;
  label: string;
}

/** Two views of the same day. Tabs: the selected one carries aria-selected. */
export function SegmentedControl<K extends string>({
  segments,
  value,
  onChange,
  label,
}: {
  segments: Segment<K>[];
  value: K;
  onChange: (key: K) => void;
  label?: string;
}) {
  return (
    <div className="ds-seg" role="tablist" aria-label={label}>
      {segments.map((s) => (
        <button
          key={s.key}
          type="button"
          role="tab"
          className="ds-seg__item"
          aria-selected={s.key === value}
          onClick={() => onChange(s.key)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
