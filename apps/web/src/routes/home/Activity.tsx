import {
  count,
  done,
  due,
  type Habit,
  monday,
  scheduleAt,
  shiftDay,
  slot,
  weekday,
} from "@web/habits/model";
import { type Change, format, quantity, shortDate } from "@web/routes/home/display";
import { useMemo, useRef, useState } from "react";

function summary(habits: Habit[], date: string) {
  const finished: string[] = [];
  const open: string[] = [];
  let completions = 0;
  for (const habit of habits) {
    completions += count(habit, date);
    if (!slot(habit, date)) continue;
    (done(habit, date) ? finished : open).push(habit.name);
  }
  const expected = finished.length + open.length;
  return { date, finished, open, expected, completions };
}
function shade(day: ReturnType<typeof summary>, today: string) {
  const total = day.finished.length;
  if (day.date > today) return "future";
  if (day.date === today && (!day.expected || day.open.length)) return "today";
  if (!total) return "";
  if (!day.open.length) return "complete";
  return total / day.expected > 0.5 ? "most" : "some";
}
function historyShade(habit: Habit, day: ReturnType<typeof summary>, today: string) {
  if (done(habit, day.date)) return "complete";
  if (day.completions) return "some";
  return day.date === today ? "today" : "";
}
export function MiniMap({ habit, today }: { habit: Habit; today: string }) {
  const first = shiftDay(monday(today), -77);
  return (
    <span className="mini-map" aria-hidden="true">
      {Array.from({ length: 84 }, (_, index) => {
        const date = shiftDay(first, index);
        return (
          <i
            key={date}
            className={
              date > today
                ? "future"
                : done(habit, date)
                  ? "complete"
                  : date === today
                    ? "today"
                    : ""
            }
          />
        );
      })}
    </span>
  );
}

type MapProps = {
  habits: Habit[];
  today: string;
  start: string;
  selected: string;
  choose: (day: string) => void;
  overview?: boolean;
  sunday?: boolean;
};
function totalsForRange(days: ReturnType<typeof summary>[], start: string, today: string) {
  const totals = Array<number>(7).fill(0);
  let all = 0;
  let events = 0;
  for (const day of days) {
    if (day.date < start || day.date > today) continue;
    if (day.expected && !day.open.length) all++;
    events += day.completions;
    totals[weekday(day.date)] += day.completions;
  }
  const best = totals.indexOf(Math.max(...totals));
  return { all, events, best };
}
function firstDay(start: string, sunday: boolean) {
  return sunday ? shiftDay(monday(shiftDay(start, 1)), -1) : monday(start);
}
export function Activity({
  habits,
  today,
  start,
  selected,
  choose,
  overview = false,
  sunday = false,
}: MapProps) {
  const [hover, setHover] = useState("");
  const grid = useRef<HTMLFieldSetElement>(null);
  const first = firstDay(start, sunday);
  const columns = Math.ceil((Date.parse(today) - Date.parse(first) + 86400000) / 604800000);
  const days = useMemo(
    () => Array.from({ length: columns * 7 }, (_, i) => summary(habits, shiftDay(first, i))),
    [habits, first, columns]
  );
  const focus = selected >= start && selected <= today ? selected : today;
  const inspected = hover || selected || today;
  const active = days.find((day) => day.date === inspected) ?? summary(habits, inspected);
  const flexible = habits.filter((habit) => due(habit, active.date) && !slot(habit, active.date));
  const { all, events, best } = totalsForRange(days, start, today);
  function move(day: string, key: string) {
    const offsets: Record<string, number> = {
      ArrowLeft: -7,
      ArrowRight: 7,
      ArrowUp: -1,
      ArrowDown: 1,
    };
    if (!Object.hasOwn(offsets, key) && key !== "Home" && key !== "End") return false;
    const next = key === "Home" ? start : key === "End" ? today : shiftDay(day, offsets[key]);
    if (next >= start && next <= today) {
      setHover("");
      grid.current?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus();
    }
    return true;
  }
  const marks = days.filter((day, index) => index % 7 === 0 && Number(day.date.slice(8)) <= 7);
  return (
    <>
      <div
        className={`calendar-map ${overview ? "overview" : ""} ${columns < 10 ? "short-map" : ""}`}
      >
        {overview && (
          <div className="day-axis" aria-hidden="true">
            {(sunday ? ["Sun", "Tue", "Thu", "Sat"] : ["Mon", "Wed", "Fri", "Sun"]).map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        )}
        <div className="map-body">
          {overview && (
            <div className="month-axis" aria-hidden="true">
              {marks.map((mark) => (
                <span
                  key={mark.date}
                  style={{ left: `${Math.min(94, (100 * days.indexOf(mark)) / (columns * 7))}%` }}
                >
                  {format(mark.date, { month: "short" })}
                </span>
              ))}
            </div>
          )}
          <fieldset
            ref={grid}
            className="cells"
            aria-label="Activity By Day. Use Arrow Keys To Explore And Enter To Select."
            onMouseLeave={() => setHover("")}
            onBlur={() => setHover("")}
          >
            {days.map((day) => {
              const date = day.date;
              if (date > today || date < start) return <i key={date} className="future" />;
              const label = `${format(date)}, ${quantity(day.completions, "Completion")}, ${day.finished.length} Of ${day.expected} Scheduled Done`;
              return (
                <button
                  type="button"
                  key={date}
                  data-date={date}
                  title={label}
                  aria-label={label}
                  aria-pressed={date === selected}
                  tabIndex={date === focus ? 0 : -1}
                  className={overview ? shade(day, today) : historyShade(habits[0], day, today)}
                  onMouseEnter={() => setHover(date)}
                  onFocus={() => setHover(date)}
                  onKeyDown={(event) => {
                    if (move(date, event.key)) event.preventDefault();
                  }}
                  onClick={() => {
                    setHover("");
                    choose(date);
                  }}
                />
              );
            })}
          </fieldset>
        </div>
      </div>
      {overview && (
        <>
          <div className="legend">
            <span>Share Of Scheduled Habits Done</span>
            <span>
              <i />
              None
            </span>
            <span>
              <i className="some" />
              Some
            </span>
            <span>
              <i className="most" />
              Most
            </span>
            <span>
              <i className="complete" />
              All
            </span>
            <span>
              <i className="today" />
              Today
            </span>
          </div>
          <div className="day-insight" aria-live="polite">
            <div className="between">
              <strong>{shortDate(active.date)}</strong>
              <span>
                {active.finished.length} Of {active.expected} Scheduled Done
              </span>
            </div>
            <p>
              <b>Done</b> · {active.finished.join(", ") || "None"}
            </p>
            <p>
              <b className="missed">{active.date === today ? "Remaining" : "Missed"}</b> ·{" "}
              {active.open.join(", ") || "None"}
            </p>
            {flexible.length > 0 && (
              <p>
                <b>Flexible</b> · {flexible.map((habit) => habit.name).join(", ")}
              </p>
            )}
          </div>
          <div className="map-summary">
            <span>
              <strong>{all}</strong> Days With Every Habit Done
            </span>
            <span>
              <strong>{quantity(events, "Completion")}</strong>
            </span>
            {events > 0 && (
              <span>
                <strong>{format(shiftDay("2024-01-07", best), { weekday: "long" })}</strong> Is Your
                Best Day
              </span>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function Correction({ habit, day, change }: { habit: Habit; day: string; change: Change }) {
  const total = count(habit, day);
  return (
    <div className="correction">
      <span>{quantity(total, "Completion")}</span>
      {!habit.archived && (
        <>
          {total > 0 && (
            <button
              type="button"
              aria-label={`Undo Last For ${habit.name}`}
              onClick={() => change(habit, day, "remove")}
            >
              Undo Last
            </button>
          )}
          <button
            type="button"
            aria-label={`Add Completion For ${habit.name}`}
            disabled={!scheduleAt(habit, day) || total >= 20}
            onClick={() => change(habit, day, "add")}
          >
            Add Completion
          </button>
        </>
      )}
    </div>
  );
}
