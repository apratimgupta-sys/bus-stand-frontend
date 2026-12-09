import { useId, type Ref } from 'react';

export interface TypeTile {
  id: string;
  name: string;
}

/** The vehicle type as large tiles (at least 48px high), one radio group; the group takes focus through `groupRef`. */
export function TypeTiles({
  legend,
  options,
  value,
  onChange,
  disabled,
  groupRef,
}: {
  legend: string;
  options: TypeTile[];
  value: string | null;
  onChange: (id: string) => void;
  disabled?: boolean;
  groupRef?: Ref<HTMLFieldSetElement>;
}) {
  const id = useId();
  return (
    <fieldset ref={groupRef} className="app-radios">
      <legend className="ds-label">{legend}</legend>
      {options.map((o) => (
        <label key={o.id} className={value === o.id ? 'app-radio app-radio--on' : 'app-radio'}>
          <input type="radio" name={`${id}-type`} checked={value === o.id} disabled={disabled} onChange={() => onChange(o.id)} aria-labelledby={`${id}-${o.id}-l`} />
          <span className="app-radio__text">
            <span id={`${id}-${o.id}-l`} className="app-radio__label">
              {o.name}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
