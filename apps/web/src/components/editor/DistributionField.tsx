import type { Distribution } from '@eventlab/domain';

interface DistributionFieldProps {
  label: string;
  value: Distribution;
  onChange: (value: Distribution) => void;
}

function NumberInput({ label, value, onChange, min = 0, step = 0.1 }: { label: string; value: number; onChange: (value: number) => void; min?: number; step?: number }) {
  return (
    <label>
      <span className="label">{label}</span>
      <input
        className="input"
        type="number"
        min={min}
        step={step}
        value={Number.isFinite(value) ? value : ''}
        onChange={(event) => {
          const next = Number(event.target.value);
          if (Number.isFinite(next)) onChange(next);
        }}
      />
    </label>
  );
}

export function DistributionField({ label, value, onChange }: DistributionFieldProps) {
  return (
    <div className="stack">
      <label>
        <span className="label">{label}</span>
        <select
          className="select"
          value={value.type}
          onChange={(event) => {
            const type = event.target.value as Distribution['type'];
            if (type === 'constant') onChange({ type, value: 1 });
            else if (type === 'uniform') onChange({ type, min: 1, max: 3 });
            else onChange({ type, mean: 2 });
          }}
        >
          <option value="constant">constant</option>
          <option value="uniform">uniform</option>
          <option value="exponential">exponential</option>
        </select>
      </label>
      {value.type === 'constant' ? <NumberInput label="value" value={value.value} onChange={(next) => onChange({ ...value, value: next })} /> : null}
      {value.type === 'uniform' ? (
        <>
          <NumberInput label="min" value={value.min} onChange={(next) => onChange({ ...value, min: next, max: Math.max(next, value.max) })} />
          <NumberInput label="max" value={value.max} onChange={(next) => onChange({ ...value, max: Math.max(next, value.min) })} />
        </>
      ) : null}
      {value.type === 'exponential' ? <NumberInput label="mean" value={value.mean} min={0.01} onChange={(next) => onChange({ ...value, mean: Math.max(0.01, next) })} /> : null}
    </div>
  );
}
