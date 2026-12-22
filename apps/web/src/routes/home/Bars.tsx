import type { CSSProperties } from "react";

type Bar = { key: string; label: string; title?: string; value: number; current?: boolean };

export function Bars({ bars, values = true }: { bars: Bar[]; values?: boolean }) {
  const max = Math.max(1, ...bars.map((bar) => bar.value));
  return (
    <ul className={`bars ${values ? "" : "dense"}`}>
      {bars.map(({ key, label, title, value, current }) => (
        <li key={key} title={title}>
          <div>
            {values && <span>{value}</span>}
            <i
              className={current ? "current" : value ? "" : "zero"}
              style={{ "--share": value / max } as CSSProperties}
            />
          </div>
          <small aria-hidden={!!title}>{label}</small>
          {title && <span className="sr-only">{title}</span>}
        </li>
      ))}
    </ul>
  );
}
