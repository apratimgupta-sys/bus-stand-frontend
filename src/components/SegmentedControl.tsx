export interface Segment<K extends string> {
  key: K;
  label: string;
  /** The label's own language, where it differs from the page's. */
  lang?: string;
}

/**
 * Two views of the same day. Tabs: the selected one carries aria-selected. With `toggle`, a choice of one
 * setting instead: a group of buttons, the selected one carrying aria-pressed.
 */
export function SegmentedControl<K extends string>({
  segments,
  value,
  onChange,
  label,
  toggle = false,
  disabled,
  className,
}: {
  segments: Segment<K>[];
  value: K;
  onChange: (key: K) => void;
  label?: string;
  toggle?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div className={className ? `ds-seg ${className}` : 'ds-seg'} role={toggle ? 'group' : 'tablist'} aria-label={label}>
      {segments.map((s) => (
        <button
          key={s.key}
          type="button"
          role={toggle ? undefined : 'tab'}
          className="ds-seg__item"
          aria-selected={toggle ? undefined : s.key === value}
          aria-pressed={toggle ? s.key === value : undefined}
          lang={s.lang}
          disabled={disabled}
          onClick={() => onChange(s.key)}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
