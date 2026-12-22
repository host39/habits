import { count, dayState, type Habit, record, scheduleAt, undo } from "@web/habits/model";
import { Dialog } from "@web/routes/home/Dialog";
import { type Change, fullDay, stateLabel } from "@web/routes/home/display";
import { HabitSquare } from "@web/routes/home/Square";

/** Correct one day. A bottom sheet on the phone. */
export function DayDialog({
  day,
  habits,
  today,
  open,
  change,
  close,
}: {
  day: string;
  habits: Habit[];
  today: string;
  open: (habit: Habit) => void;
  change: Change;
  close: () => void;
}) {
  const present = habits.filter((habit) => scheduleAt(habit, day));
  return (
    <Dialog title={fullDay(day)} className="sheet-dialog" close={close}>
      <div className="dialog-body">
        {present.map((habit) => {
          const total = count(habit, day);
          return (
            <div className="correct-row" key={habit.id}>
              <HabitSquare habit={habit} day={day} today={today} />
              <button type="button" className="habit-name" onClick={() => open(habit)}>
                <strong>{habit.name}</strong>
                <small>{stateLabel(habit, day, dayState(habit, day, today))}</small>
              </button>
              {!habit.archived && (
                <div className="actions">
                  {total > 0 && (
                    <button
                      type="button"
                      aria-label={`Undo Last For ${habit.name}`}
                      onClick={() => change(habit, undo(habit, day, today))}
                    >
                      Undo
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label={`Add Completion For ${habit.name}`}
                    disabled={total >= 20}
                    onClick={() => change(habit, record(habit, day, today))}
                  >
                    Add
                  </button>
                </div>
              )}
            </div>
          );
        })}
        {!present.length && <p className="empty">No Habits On This Day</p>}
      </div>
    </Dialog>
  );
}
