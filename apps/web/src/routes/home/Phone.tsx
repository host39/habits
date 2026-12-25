import { done, shiftDay } from "@web/habits/model";
import { AnyDay, DueToday, type ListProps } from "@web/routes/home/DueLists";
import { format, groups, isDue, monthDay, weekStart } from "@web/routes/home/display";
import { DateHeading, Filters, type HomeProps } from "@web/routes/home/Home";
import { dayLetter } from "@web/routes/home/Square";
import { Tracker } from "@web/routes/home/Tracker";
import { useState } from "react";

function WeekStrip({
  start,
  today,
  select,
}: {
  start: string;
  today: string;
  select: (day: string) => void;
}) {
  return (
    <div className="week-strip">
      {Array.from({ length: 7 }, (_, index) => {
        const day = shiftDay(start, index);
        const letter = dayLetter(day);
        const number = Number(day.slice(8));
        return (
          <button
            type="button"
            key={day}
            aria-label={`${letter} ${number}`}
            aria-description={format(day, { weekday: "long", month: "long", day: "numeric" })}
            aria-current={day === today ? "date" : undefined}
            disabled={day > today}
            onClick={() => select(day)}
          >
            <span>{letter}</span>
            {` ${number}`}
          </button>
        );
      })}
    </div>
  );
}

export function PhoneToday(props: HomeProps) {
  const { habits, today, options, open, change, correct, create } = props;
  const sunday = options.weekStart === "Sunday";
  const due = habits.filter((habit) => isDue(habit, today));
  const lists: ListProps = { habits, today, phone: true, sunday, open, change };
  return (
    <>
      <header className="page-head">
        <DateHeading today={today} />
        <div className="done-today">
          <span>Done Today</span>
          <strong>
            {due.filter((habit) => done(habit, today)).length} <small>Of {due.length}</small>
          </strong>
        </div>
      </header>
      <WeekStrip
        start={weekStart(today, sunday)}
        today={today}
        select={(day) => correct(day, habits)}
      />
      <DueToday
        {...lists}
        empty={
          habits.length ? (
            "Nothing Due Today"
          ) : (
            <>
              <h3>No Habits Yet</h3>
              <button type="button" className="text-link" onClick={create}>
                Create Your First Habit
              </button>
            </>
          )
        }
      />
      <AnyDay {...lists} />
    </>
  );
}

export function PhoneTracker({ habits, today, options, open, change, correct }: HomeProps) {
  const [group, setGroup] = useState("All");
  const start = shiftDay(weekStart(today, options.weekStart === "Sunday"), -7);
  return (
    <>
      <header className="page-head compact">
        <h1>Tracker</h1>
        <span className="mono">
          {monthDay(start)} To {monthDay(shiftDay(start, 13))}
        </span>
      </header>
      <Filters items={["All", ...groups]} selected={group} select={setGroup} />
      <Tracker
        habits={habits.filter((habit) => group === "All" || habit.group === group)}
        today={today}
        start={start}
        weeks={2}
        phone
        open={open}
        change={change}
        correct={correct}
        empty={habits.length ? "No Matching Habits" : "No Habits Yet"}
      />
    </>
  );
}
