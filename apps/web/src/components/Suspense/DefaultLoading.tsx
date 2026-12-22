import "@web/components/Suspense/loading.css";

/** One string per habit; `x` is a day it was done. */
const WEEK = ["xxx.xxx", "x.xx.xx", ".xx.x.x", "xxxxxx."];
const DAYS = WEEK.flatMap((days, row) =>
  [...days].map((day, column) => ({ key: `${row}-${column}`, row, column, done: day === "x" }))
);

/** Days on the tracker fill in, one after the other. */
export function DefaultLoading({ label = "Opening Habits" }: { label?: string }) {
  return (
    <div role="status" className="app app-loading" data-theme="Match System">
      <svg aria-hidden="true" className="app-loading-art" viewBox="0 0 120 80">
        {DAYS.map(({ key, row, column, done }) => {
          const place = { x: 6 + column * 16, y: 10 + row * 16, width: 12, height: 12, rx: 3 };
          return (
            <g key={key}>
              <rect className="art-line" {...place} />
              {done && (
                <rect
                  className="art-accent art-on"
                  {...place}
                  style={{ animationDelay: `${column * 0.2 + row * 0.06}s` }}
                />
              )}
            </g>
          );
        })}
      </svg>
      {label}
    </div>
  );
}
