import { atRisk, done, type Habit, monday, settled, shiftDay } from "@web/habits/model";
import type { HomeSection, Preferences } from "@web/habits/preferences";
import { Bars } from "@web/routes/home/Bars";
import { AnyDay, AtRisk, DueToday, type ListProps } from "@web/routes/home/DueLists";
import {
  type Change,
  format,
  groups,
  isDue,
  monthDay,
  percentage,
  quantity,
  run,
  weekProgress,
  weekStart,
} from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { Tracker } from "@web/routes/home/Tracker";
import { type ReactNode, useState } from "react";

export type HomeProps = {
  habits: Habit[];
  today: string;
  options: Preferences;
  open: (habit: Habit) => void;
  change: Change;
  correct: (day: string, habits: Habit[]) => void;
  create: () => void;
};

export function DateHeading({ today, year = false }: { today: string; year?: boolean }) {
  return (
    <div className="date-heading">
      <p className="mono today-text">{format(today, { weekday: "long" })}</p>
      <h1>
        {format(today, { month: "long", day: "numeric", year: year ? "numeric" : undefined })}
      </h1>
    </div>
  );
}

function Figures({ habits, today }: { habits: Habit[]; today: string }) {
  const due = habits.filter((habit) => isDue(habit, today));
  const week = weekProgress(habits, today);
  let complete = 0;
  let expected = 0;
  let longest = { days: 0, current: 0, unit: "Day" };
  for (const habit of habits) {
    const recent = settled(habit, shiftDay(today, -29), today);
    complete += recent.complete;
    expected += recent.expected;
    const { current, unit, daysPerUnit } = run(habit, today);
    if (current * daysPerUnit > longest.days)
      longest = { days: current * daysPerUnit, current, unit };
  }
  const [streak, unit] = quantity(longest.current, longest.unit).split(" ");
  const figures = [
    ["Done Today", due.filter((habit) => done(habit, today)).length, `Of ${due.length}`],
    ["This Week", week.complete, `Of ${week.expected}`],
    ["Last 30 Days", percentage(expected ? Math.round((100 * complete) / expected) : null), ""],
    ["Longest Streak", streak, unit],
  ];
  return (
    <section className="figures" aria-label="Day Figures">
      {figures.map(([label, value, note]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>
            {value} {note && <small>{note}</small>}
          </strong>
        </div>
      ))}
    </section>
  );
}

function WeeklyChart({ habits, today }: { habits: Habit[]; today: string }) {
  const year = today.slice(0, 4);
  const totals = new Map<string, number>();
  let total = 0;
  for (const habit of habits) {
    for (const event of habit.completions) {
      if (!event.day.startsWith(year)) continue;
      const week = monday(event.day);
      totals.set(week, (totals.get(week) ?? 0) + 1);
      total++;
    }
  }
  const bars = [];
  let month = "";
  for (let week = monday(`${year}-01-01`); week <= `${year}-12-31`; week = shiftDay(week, 7)) {
    const start = week < `${year}-01-01` ? `${year}-01-01` : week;
    const name = format(start, { month: "short" });
    const value = totals.get(week) ?? 0;
    bars.push({
      key: week,
      label: name === month ? "" : name,
      title: `Week Of ${monthDay(start)}, ${quantity(value, "Completion")}`,
      value,
      current: week === monday(today),
    });
    month = name;
  }
  return (
    <section className="weekly-chart" aria-label="Completions By Week">
      <div className="chart-head">
        <h2>Completions By Week, {year}</h2>
        <span className="mono">{total.toLocaleString("en")} Total</span>
      </div>
      <Bars bars={bars} values={false} />
    </section>
  );
}

const filters: Record<string, (habit: Habit, today: string) => boolean> = {
  "All Habits": () => true,
  ...Object.fromEntries(groups.map((group) => [group, (habit: Habit) => habit.group === group])),
  "Due Today": isDue,
  "At Risk": atRisk,
};

export function Filters({
  items,
  selected,
  select,
}: {
  items: string[];
  selected: string;
  select: (item: string) => void;
}) {
  return (
    <div className="filters">
      {items.map((item) => (
        <button
          type="button"
          key={item}
          aria-pressed={item === selected}
          onClick={() => select(item)}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

const lists: HomeSection[] = ["due", "anyDay", "atRisk"];

/** Runs of sections that share the sheet: the tracker beside the day lists. */
function layout(sections: Preferences["sections"]) {
  const blocks: HomeSection[][] = [];
  let sheet: HomeSection[] | null = null;
  for (const { id, shown } of sections) {
    if (!shown) continue;
    if (id !== "tracker" && !lists.includes(id)) {
      blocks.push([id]);
      sheet = null;
    } else if (sheet) sheet.push(id);
    else {
      sheet = [id];
      blocks.push(sheet);
    }
  }
  return blocks;
}

function Sheet({
  ids,
  tracker,
  list,
}: {
  ids: HomeSection[];
  tracker: ReactNode;
  list: (id: HomeSection) => ReactNode;
}) {
  const side = ids.filter((id) => id !== "tracker");
  const column = !!side.length && (
    <div className="day-lists" key="lists">
      {side.map(list)}
    </div>
  );
  if (side.length === ids.length) return <div className="lists-only">{column}</div>;
  const first = ids[0] === "tracker";
  return (
    <div className={`sheet ${side.length ? "" : "full"} ${first ? "" : "lists-first"}`}>
      {first && tracker}
      {column}
      {!first && tracker}
    </div>
  );
}

export function TrackerHome({
  habits,
  today,
  options,
  open,
  change,
  correct,
  create,
  customize,
}: HomeProps & { customize: () => void }) {
  const [filter, setFilter] = useState("All Habits");
  const [page, setPage] = useState(0);
  const { range, sections, dayEnd } = options;
  const sunday = options.weekStart === "Sunday";
  const start = shiftDay(weekStart(today, sunday), 7 * (1 - range + page * range));
  const blocks = layout(sections);
  const figuresFirst = blocks[0]?.[0] === "figures";
  const showsTracker = sections.some(({ id, shown }) => id === "tracker" && shown);
  const listProps: ListProps = { habits, today, phone: false, sunday, open, change };
  const figures = <Figures key="figures" habits={habits} today={today} />;
  const tracker = (
    <Tracker
      key="tracker"
      habits={habits.filter((habit) => filters[filter](habit, today))}
      today={today}
      start={start}
      weeks={range}
      phone={false}
      open={open}
      change={change}
      correct={correct}
      empty={habits.length ? "No Matching Habits" : "No Habits Yet"}
    />
  );
  function list(id: HomeSection) {
    if (id === "anyDay") return <AnyDay key={id} {...listProps} />;
    if (id === "atRisk") return <AtRisk key={id} {...listProps} dayEnd={dayEnd} />;
    return (
      <DueToday
        key={id}
        {...listProps}
        empty={
          habits.length ? (
            "Nothing Due Today"
          ) : (
            <button type="button" className="text-link" onClick={create}>
              Create Your First Habit
            </button>
          )
        }
      />
    );
  }
  return (
    <>
      <header className="page-head">
        <DateHeading today={today} year />
        {figuresFirst && figures}
      </header>
      <div className="toolbar">
        {showsTracker && (
          <Filters items={Object.keys(filters)} selected={filter} select={setFilter} />
        )}
        <div className="toolbar-end">
          {showsTracker && (
            <>
              <button
                type="button"
                className="square-button"
                aria-label="Previous Weeks"
                disabled={!habits.some((habit) => habit.schedules[0].starts < start)}
                onClick={() => setPage(page - 1)}
              >
                <Icon name="back" />
              </button>
              <span className="mono" aria-live="polite">
                {monthDay(start)} To {monthDay(shiftDay(start, range * 7 - 1))}
              </span>
              <button
                type="button"
                className="square-button"
                aria-label="Next Weeks"
                disabled={page === 0}
                onClick={() => setPage(page + 1)}
              >
                <Icon name="forward" />
              </button>
            </>
          )}
          <button type="button" onClick={customize}>
            Customize Home
          </button>
        </div>
      </div>
      {blocks.map((ids, index) => {
        if (ids[0] === "figures") return index ? figures : null;
        if (ids[0] === "weeks") return <WeeklyChart key="weeks" habits={habits} today={today} />;
        return <Sheet key={ids.join()} ids={ids} tracker={tracker} list={list} />;
      })}
    </>
  );
}
