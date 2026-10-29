import type { SavingsDaily } from '../shared/types';

export function SavingsChart({
  daily,
  label,
}: {
  daily: SavingsDaily[];
  label: (row: SavingsDaily) => string;
}) {
  const max = Math.max(1, ...daily.map((d) => d.savedMb));
  return (
    <figure className="savings-chart">
      <div className="savings-bars">
        {daily.map((d) => (
          <button key={d.date} type="button" className="savings-bar" aria-label={label(d)}>
            <span
              className="savings-bar-closed"
              style={{ height: `${(d.closedMb / max) * 100}%` }}
            />
            <span
              className="savings-bar-suspended"
              style={{ height: `${(d.suspendedMb / max) * 100}%` }}
            />
          </button>
        ))}
      </div>
      <figcaption className="savings-axis">
        <span>{daily[0]?.date}</span>
        <span>{daily[daily.length - 1]?.date}</span>
      </figcaption>
    </figure>
  );
}
