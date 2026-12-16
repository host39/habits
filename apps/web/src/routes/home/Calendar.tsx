import { type Habit, monday, scheduleAt, shiftDay } from "@web/habits/model";
import { Activity, Correction } from "@web/routes/home/Activity";
import { type Change, cadence, format } from "@web/routes/home/display";
import { useState } from "react";

export function Calendar({
  today,
  initial,
  habits,
  open,
  change,
  sunday,
  phone,
}: {
  today: string;
  initial: string;
  habits: Habit[];
  open: (habit: Habit) => void;
  change: Change;
  sunday: boolean;
  phone: boolean;
}) {
  const [date, setDate] = useState(initial);
  const selected = date > today ? today : date;
  const week = sunday ? shiftDay(monday(shiftDay(today, 1)), -1) : monday(today);
  const start = shiftDay(week, phone ? -119 : -175);
  const eligible = habits.filter((habit) => scheduleAt(habit, selected));
  return (
    <>
      <header className="page-head">
        <h1>Calendar</h1>
        <label className="date-filter">
          <span className="sr-only">Select Date</span>
          <input
            type="date"
            min="1900-01-01"
            max={today}
            value={selected}
            onChange={(event) => {
              if (event.target.value && event.target.validity.valid) setDate(event.target.value);
            }}
          />
        </label>
      </header>
      <div className="stack calendar-content">
        <section className="card">
          <div className="between">
            <h2>Last {phone ? 18 : 26} Weeks</h2>
            <button type="button" className="text-link" onClick={() => setDate(today)}>
              Today
            </button>
          </div>
          <Activity
            habits={habits}
            today={today}
            start={start}
            selected={selected}
            choose={setDate}
            sunday={sunday}
            overview
          />
        </section>
        <section className="card">
          <h2>{format(selected)}</h2>
          {eligible.map((habit) => (
            <div className="edit-day" key={habit.id}>
              <button type="button" className="plain habit-label" onClick={() => open(habit)}>
                <strong>{habit.name}</strong>
                <small>{cadence(habit, selected)}</small>
              </button>
              <Correction habit={habit} day={selected} change={change} />
            </div>
          ))}
          {!eligible.length && <p className="empty">No Habits On This Date</p>}
        </section>
      </div>
    </>
  );
}
