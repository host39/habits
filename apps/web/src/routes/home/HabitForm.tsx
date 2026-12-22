import {
  type Group,
  type Habit,
  nextDue,
  recurrence,
  type Schedule,
  secureId,
  shiftDay,
} from "@web/habits/model";
import { format, groups, linkedServer, weekdays } from "@web/routes/home/display";
import { type FormEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import "@web/assets/styles/form.css";

const choices = [
  ["daily", "Daily"],
  ["alternate", "Every Other Day"],
  ["days", "Days Of Week"],
  ["weekly", "Times Per Week"],
  ["custom", "Custom"],
] as const;

const compact = window.matchMedia("(max-width: 700px)");
function watchLayout(render: () => void) {
  compact.addEventListener("change", render);
  return () => compact.removeEventListener("change", render);
}

function revisions(habit: Habit | null, schedule: Schedule) {
  if (!habit) return [schedule];
  const previous = habit.schedules.at(-1);
  if (
    previous &&
    previous.cadence === schedule.cadence &&
    previous.perDay === schedule.perDay &&
    previous.rule === schedule.rule &&
    (schedule.cadence !== "weekly" || previous.target === schedule.target)
  ) {
    return habit.schedules;
  }
  return [...habit.schedules.filter((item) => item.starts < schedule.starts), schedule];
}

function dueLabel(habit: Habit, today: string) {
  const day = nextDue(habit, today);
  if (!day) return "—";
  if (day !== today) return format(day);
  return habit.schedules.at(-1)?.cadence === "weekly" ? "Any Day This Week" : "Today";
}

type Draft = Required<Omit<Schedule, "rule">> & {
  name: string;
  group: Group;
  reminder: string;
};
type Fields = {
  draft: Draft;
  change: (updates: Partial<Draft>) => void;
};

function Frequency({ draft: { cadence, days, target, interval }, change }: Fields) {
  function toggle(day: number) {
    change({ days: days.includes(day) ? days.filter((item) => item !== day) : [...days, day] });
  }
  return (
    <fieldset className="habit-frequency">
      <legend>How Often</legend>
      <div className="habit-choices">
        {choices.map(([value, label]) => (
          <button
            type="button"
            key={value}
            aria-pressed={cadence === value}
            onClick={() => change({ cadence: value })}
          >
            {label}
          </button>
        ))}
      </div>
      {cadence === "days" && (
        <div className="habit-choices habit-weekdays">
          {weekdays.map((label, index) => {
            const day = (index + 1) % 7;
            return (
              <button
                type="button"
                key={label}
                aria-pressed={days.includes(day)}
                onClick={() => toggle(day)}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
      {cadence === "weekly" && (
        <div className="habit-target">
          <button
            type="button"
            aria-label="Decrease Weekly Target"
            disabled={target === 1}
            onClick={() => change({ target: target - 1 })}
          >
            −
          </button>
          <output aria-label="Weekly Target">{target}</output>
          <button
            type="button"
            aria-label="Increase Weekly Target"
            disabled={target === 7}
            onClick={() => change({ target: target + 1 })}
          >
            +
          </button>
          <span>
            {target === 1 ? "Time" : "Times"} Each Week
            <span className="habit-wide">, Any Days</span>
          </span>
        </div>
      )}
      {cadence === "custom" && (
        <label className="habit-target">
          Every
          <input
            aria-label="Interval In Days"
            type="number"
            required
            min={1}
            max={365}
            value={interval || ""}
            onChange={(event) => change({ interval: Number(event.target.value) })}
          />
          {interval === 1 ? "Day" : "Days"}
        </label>
      )}
    </fieldset>
  );
}

type Props = {
  close: () => void;
  create: (habit: Habit) => void;
  today: string;
  editing: Habit | null;
  notice: string;
};

function newDraft({ editing, today }: Props): Draft {
  const initial = editing?.schedules.at(-1);
  return {
    name: editing?.name ?? "",
    group: editing?.group ?? "Health",
    reminder: editing?.reminder ?? "",
    cadence: initial?.cadence ?? "daily",
    days: initial?.days ?? [1, 2, 3, 4, 5],
    target: initial?.target ?? 3,
    perDay: initial?.perDay ?? 1,
    interval: initial?.interval ?? 3,
    starts: editing?.schedules[0].starts ?? today,
  };
}

function preview(draft: Draft, editing: Habit | null, today: string): Habit {
  const { cadence, perDay, interval, days, target, starts } = draft;
  const schedule: Schedule = {
    starts: editing && starts < today ? today : starts,
    cadence,
    days,
    target,
    perDay,
    ...(cadence === "custom" && { interval }),
    rule: recurrence(draft),
  };
  return {
    id: editing?.id ?? "",
    name: draft.name.trim(),
    group: draft.group,
    reminder: draft.reminder || undefined,
    schedules: revisions(editing, schedule),
    completions: editing?.completions ?? [],
    archived: editing?.archived ?? false,
  };
}

function scheduleError(draft: Draft, editing: Habit | null, today: string) {
  const { cadence, days, interval, perDay, starts } = draft;
  if (cadence === "days" && !days.length) return "Choose At Least One Day";
  if (cadence === "custom" && (!Number.isInteger(interval) || interval < 1 || interval > 365))
    return "Enter An Interval Of 1–365 Days";
  if (!Number.isInteger(perDay) || perDay < 1 || perDay > 20) return "Enter 1–20 Times Per Day";
  if (
    !editing &&
    (starts.length !== 10 || starts < shiftDay(today, -3650) || starts > shiftDay(today, 365))
  )
    return "Choose A Valid Start Date";
  return "";
}

function Reminder({ draft: { reminder }, change }: Fields) {
  return (
    <div className="habit-reminder">
      <label>
        Reminder
        <input
          aria-describedby={reminder ? "habit-reminder-note" : undefined}
          type="time"
          value={reminder}
          onChange={(event) => change({ reminder: event.target.value })}
        />
      </label>
      {reminder && (
        <button type="button" aria-label="Clear Reminder" onClick={() => change({ reminder: "" })}>
          ×
        </button>
      )}
    </div>
  );
}

function ScheduleFields({
  draft,
  change,
  mobile,
  expanded,
  editing,
  taskies,
  today,
}: Fields & {
  mobile: boolean;
  expanded: boolean;
  editing: boolean;
  taskies: string | null;
  today: string;
}) {
  const dailyGoal = (
    <label>
      Times Per Day
      <input
        type="number"
        min={1}
        max={20}
        required
        value={draft.perDay || ""}
        onChange={(event) => change({ perDay: Number(event.target.value) })}
      />
    </label>
  );
  return (
    <>
      {!mobile && dailyGoal}
      <Reminder draft={draft} change={change} />
      {expanded && (
        <>
          {mobile && dailyGoal}
          <label>
            Starts
            <input
              type="date"
              disabled={editing}
              required
              min={shiftDay(today, -3650)}
              max={shiftDay(today, 365)}
              value={draft.starts}
              onChange={(event) => change({ starts: event.target.value })}
            />
          </label>
          {editing && (
            <p>
              Schedule Changes Apply {draft.starts > today ? "On The Start Date" : "Today"}. Earlier
              History Stays The Same.
            </p>
          )}
        </>
      )}
      {draft.reminder && <p id="habit-reminder-note">Reminders Appear While Habits Is Open</p>}
      {expanded && (
        <label className="habit-taskies">
          Link To A Taskies Task
          <select disabled>
            <option>{taskies ? `Linked On ${taskies}` : "Taskies Not Connected"}</option>
          </select>
        </label>
      )}
    </>
  );
}

function Rule({
  error,
  habit,
  today,
  mobile,
}: {
  error: string;
  habit: Habit;
  today: string;
  mobile: boolean;
}) {
  if (error) return <div role="alert">{error}</div>;
  const schedule = habit.schedules.at(-1);
  return (
    <div aria-live="polite">
      Rule{" "}
      <code>
        {schedule?.rule}
        {schedule?.cadence === "weekly" && `, Target ${schedule.target}`}
      </code>
      {!mobile && (
        <span>
          Next Due <strong>{dueLabel(habit, today)}</strong>
        </span>
      )}
    </div>
  );
}

export default function HabitForm(props: Props) {
  const { close, create, today, editing, notice } = props;
  const dialog = useRef<HTMLDialogElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const mobile = useSyncExternalStore(watchLayout, () => compact.matches);
  const [expanded, setExpanded] = useState(false);
  const [id] = useState(() => editing?.id ?? secureId());
  const [draft, setDraft] = useState(() => newDraft(props));
  const change = (updates: Partial<Draft>) => setDraft({ ...draft, ...updates });
  const habit = preview(draft, editing, today);
  const error = scheduleError(draft, editing, today);
  const ready = !!habit.name && !error;

  useLayoutEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    if (!compact.matches) nameField.current?.focus();
    return () => modal?.close();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready) create({ ...habit, id });
  }

  const groupField = (
    <label>
      Group
      <select
        value={draft.group}
        onChange={(event) => change({ group: event.target.value as Group })}
      >
        {groups.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </select>
    </label>
  );

  return (
    <dialog
      ref={dialog}
      aria-labelledby="habit-title"
      className="habit-dialog"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form onSubmit={submit}>
        <header>
          <h2 id="habit-title">{editing ? "Edit Habit" : "New Habit"}</h2>
          <button type="button" aria-label={mobile ? "Cancel" : "Close"} onClick={close}>
            {mobile ? "Cancel" : "×"}
          </button>
        </header>
        <div className="habit-fields">
          {notice && (
            <div role="alert" className="error-banner">
              {notice}
            </div>
          )}
          <label className="habit-name-field">
            Name
            <input
              ref={nameField}
              required
              maxLength={120}
              placeholder="e.g. Exercise"
              value={draft.name}
              onChange={(event) => change({ name: event.target.value })}
            />
          </label>
          {!mobile && groupField}
          <div className="habit-pattern">
            <Frequency draft={draft} change={change} />
            <div className="habit-rule">
              <Rule error={error} habit={habit} today={today} mobile={mobile} />
              {mobile && (
                <button
                  type="button"
                  aria-expanded={expanded}
                  onClick={() => setExpanded(!expanded)}
                >
                  {expanded ? "Less" : "More Options"}
                </button>
              )}
            </div>
          </div>
          {mobile && groupField}
          <ScheduleFields
            draft={draft}
            change={change}
            mobile={mobile}
            expanded={!mobile || expanded}
            editing={!!editing}
            taskies={linkedServer(editing, "taskies")}
            today={today}
          />
        </div>
        <footer>
          {!mobile && (
            <button type="button" onClick={close}>
              Cancel
            </button>
          )}
          <button type="submit" className="primary" disabled={!ready}>
            {editing ? "Save Changes" : "Create Habit"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
