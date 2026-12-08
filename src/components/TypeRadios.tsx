import { useId } from 'react';

export interface TypeOption {
  id: string;
  name: string;
  /** A second line, such as the current fee. */
  sub?: string;
}

/** One vehicle type out of a list, as radio cards (the same look as the route type on a bus). */
export function TypeRadios({
  legend,
  options,
  value,
  onChange,
  disabled,
}: {
  legend: string;
  options: TypeOption[];
  value: string | null;
  onChange: (id: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="app-radios">
      <legend className="ds-label">{legend}</legend>
      {options.map((o) => (
        <label key={o.id} className={value === o.id ? 'app-radio app-radio--on' : 'app-radio'}>
          <input type="radio" name={`${id}-type`} checked={value === o.id} disabled={disabled} onChange={() => onChange(o.id)} aria-labelledby={`${id}-${o.id}-l`} />
          <span className="app-radio__text">
            <span id={`${id}-${o.id}-l`} className="app-radio__label">
              {o.name}
            </span>
            {o.sub && <span className="app-radio__sub">{o.sub}</span>}
          </span>
        </label>
      ))}
    </fieldset>
  );
}
