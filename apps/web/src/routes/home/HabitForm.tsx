import {
  dayState,
  type Group,
  type Habit,
  recurrence,
  type Schedule,
  secureId,
  shiftDay,
} from "@web/habits/model";
import { Dialog } from "@web/routes/home/Dialog";
import {
  groups,
  linkedServer,
  monthDay,
  quantity,
  stateLabel,
  weekdays,
  weekStart,
} from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { DayLetter, Square } from "@web/routes/home/Square";
import { type FormEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import "@web/assets/styles/form.css";

const choices = [
  ["daily", "Every Day"],
  ["days", "Selected Days"],
  ["custom", "Every Few Days"],
  ["weekly", "Times Per Week"],
] as const;

type Draft = {
  name: string;
  group: Group;
  reminder: string;
  kind: (typeof choices)[number][0];
  days: number[];
  target: number;
  perDay: number;
  interval: number;
  starts: string;
};
type Fields = {
  draft: Draft;
  change: (updates: Partial<Draft>) => void;
};

function revisions(habit: Habit | null, schedule: Schedule) {
  if (!habit) return [schedule];
  const previous = habit.schedules.at(-1);
  // The rule alone names the days: the same one can be stored as Alternate or as a two-day interval.
  if (
    previous &&
    previous.perDay === schedule.perDay &&
    previous.rule === schedule.rule &&
    (schedule.cadence !== "weekly" || previous.target === schedule.target)
  ) {
    return habit.schedules;
  }
  return [...habit.schedules.filter((item) => item.starts < schedule.starts), schedule];
}

function Stepper({
  label,
  value,
  max,
  change,
}: {
  label: string;
  value: number;
  max: number;
  change: (value: number) => void;
}) {
  return (
    <fieldset className="stepper">
      <legend>{label}</legend>
      <div>
        <button
          type="button"
          className="square-button"
          aria-label={`Decrease ${label}`}
          disabled={value <= 1}
          onClick={() => change(value - 1)}
        >
          <Icon name="minus" />
        </button>
        <output aria-label={label}>{value}</output>
        <button
          type="button"
          className="square-button"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => change(value + 1)}
        >
          <Icon name="plus" />
        </button>
      </div>
    </fieldset>
  );
}

function ScheduleFields({ draft: { kind, days, target, interval }, change }: Fields) {
  function toggle(day: number) {
    change({ days: days.includes(day) ? days.filter((item) => item !== day) : [...days, day] });
  }
  return (
    <>
      <fieldset>
        <legend>Schedule</legend>
        <div className="segments schedule-kinds">
          {choices.map(([value, label]) => (
            <button
              type="button"
              key={value}
              aria-pressed={kind === value}
              onClick={() => change({ kind: value })}
            >
              {label}
            </button>
          ))}
        </div>
      </fieldset>
      {kind === "days" && (
        <fieldset>
          <legend>Days Of Week</legend>
          <div className="segments schedule-days">
            {weekdays.map((label, index) => {
              const day = (index + 1) % 7;
              return (
                <button
                  type="button"
                  key={label}
                  aria-label={label}
                  aria-pressed={days.includes(day)}
                  onClick={() => toggle(day)}
                >
                  {label[0]}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      {kind === "custom" && (
        <label className="interval">
          Interval In Days
          <input
            type="number"
            inputMode="numeric"
            required
            min={1}
            max={365}
            value={interval || ""}
            onChange={(event) => change({ interval: Number(event.target.value) })}
          />
        </label>
      )}
      {kind === "weekly" && (
        <Stepper
          label="Weekly Target"
          value={target}
          max={7}
          change={(value) => change({ target: value })}
        />
      )}
    </>
  );
}

function Reminder({ draft: { reminder }, change }: Fields) {
  return (
    <div className="reminder-field">
      <label>
        Reminder
        <input
          type="time"
          value={reminder}
          onChange={(event) => change({ reminder: event.target.value })}
        />
      </label>
      {reminder && (
        <button type="button" aria-label="Clear Reminder" onClick={() => change({ reminder: "" })}>
          <Icon name="close" />
        </button>
      )}
    </div>
  );
}

function Preview({
  habit,
  today,
  phone,
  sunday,
  error,
}: {
  habit: Habit;
  today: string;
  phone: boolean;
  sunday: boolean;
  error: string;
}) {
  if (error)
    return (
      <div role="alert" className="error-banner">
        {error}
      </div>
    );
  const start = weekStart(today, sunday);
  const days = Array.from({ length: phone ? 7 : 14 }, (_, index) => {
    const day = shiftDay(start, index);
    const state = day < today ? "blank" : dayState(habit, day, today);
    const open = state === "blank" && day >= today && day >= habit.schedules[0].starts;
    return { day, state: open ? ("off" as const) : state };
  });
  const goal = habit.schedules.at(-1);
  const total = days.filter(({ state }) => !["blank", "off"].includes(state)).length;
  const note =
    goal?.cadence === "weekly"
      ? `Any ${quantity(goal.target, "Day")} A Week`
      : quantity(total, "Scheduled Day");
  return (
    <section className="preview" aria-label={phone ? "This Week" : "Next Two Weeks"}>
      <div>
        <span>{phone ? "This Week" : "Next Two Weeks"}</span>
        <span className="mono" aria-live="polite">
          {note}
        </span>
      </div>
      <div className="preview-days">
        {days.map(({ day, state }) => (
          <div key={day}>
            <DayLetter day={day} />
            <Square
              day={day}
              shade={state}
              label={`${monthDay(day)}, ${stateLabel(habit, day, state)}`}
            />
            <small className="mono">{Number(day.slice(8))}</small>
          </div>
        ))}
      </div>
    </section>
  );
}

type Props = {
  close: () => void;
  create: (habit: Habit) => void;
  today: string;
  editing: Habit | null;
  /** A name typed before the form opened. */
  name: string;
  notice: string;
  retry?: () => void;
  phone: boolean;
  sunday: boolean;
};

function newDraft({ editing, name, today }: Props): Draft {
  const initial = editing?.schedules.at(-1);
  const kind = initial?.cadence ?? "daily";
  return {
    name: editing?.name ?? name,
    group: editing?.group ?? "Health",
    reminder: editing?.reminder ?? "",
    kind: kind === "alternate" ? "custom" : kind,
    days: initial?.days.length ? initial.days : [1, 2, 3, 4, 5],
    target: initial?.target ?? 3,
    perDay: initial?.perDay ?? 1,
    interval: kind === "alternate" ? 2 : (initial?.interval ?? 3),
    starts: editing?.schedules[0].starts ?? today,
  };
}

/** `valid` is false while the schedule has a mistake, which has no rule. */
function build(draft: Draft, editing: Habit | null, today: string, valid: boolean): Habit {
  const { kind, perDay, interval, days, target, starts } = draft;
  const cadence = kind === "custom" && interval === 2 ? "alternate" : kind;
  const schedule: Omit<Schedule, "rule"> = {
    starts: editing && starts < today ? today : starts,
    cadence,
    days,
    target,
    perDay,
    ...(cadence === "custom" && { interval }),
  };
  return {
    id: editing?.id ?? "",
    name: draft.name.trim(),
    group: draft.group,
    reminder: draft.reminder || undefined,
    schedules: revisions(editing, { ...schedule, rule: valid ? recurrence(schedule) : "" }),
    completions: editing?.completions ?? [],
    archived: editing?.archived ?? false,
  };
}

function scheduleError(draft: Draft, editing: Habit | null, today: string) {
  const { kind, days, interval, starts } = draft;
  if (kind === "days" && !days.length) return "Choose At Least One Day";
  if (kind === "custom" && (!Number.isInteger(interval) || interval < 1 || interval > 365))
    return "Enter An Interval Of 1 To 365 Days";
  if (
    !editing &&
    (starts.length !== 10 || starts < shiftDay(today, -3650) || starts > shiftDay(today, 365))
  )
    return "Choose A Valid Start Date";
  return "";
}

function Notes({ draft, editing, today }: { draft: Draft; editing: Habit | null; today: string }) {
  const server = linkedServer(editing, "taskies");
  const notes: ReactNode[] = [];
  if (editing)
    notes.push(
      `Schedule changes apply ${draft.starts > today ? "on the start date" : "today"}. Earlier history stays the same.`
    );
  if (draft.reminder) notes.push("Reminders appear while Habits is open.");
  if (server) notes.push(`Shown in Taskies on ${server}.`);
  return !!notes.length && <p className="notes">{notes.join(" ")}</p>;
}

export default function HabitForm(props: Props) {
  const { close, create, today, editing, notice, retry, phone, sunday } = props;
  const nameField = useRef<HTMLInputElement>(null);
  const [id] = useState(() => editing?.id ?? secureId());
  const [draft, setDraft] = useState(() => newDraft(props));
  const change = (updates: Partial<Draft>) => setDraft({ ...draft, ...updates });
  const error = scheduleError(draft, editing, today);
  const habit = build(draft, editing, today, !error);
  const ready = !!habit.name && !error;

  useLayoutEffect(() => {
    // Focusing the field on a phone would cover the sheet with the keyboard.
    if (!matchMedia("(max-width: 700px)").matches) nameField.current?.focus();
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready && !retry) create({ ...habit, id });
  }

  return (
    <Dialog
      title={editing ? "Edit Habit" : "New Habit"}
      className="habit-dialog sheet-dialog"
      close={close}
      dismissable={false}
    >
      <form onSubmit={submit}>
        <div className="habit-fields">
          {notice && (
            <div role="alert" className="error-banner">
              {notice}
            </div>
          )}
          <div className="name-row">
            <label>
              Name
              <input
                ref={nameField}
                name="habit"
                required
                autoComplete="off"
                maxLength={120}
                value={draft.name}
                onChange={(event) => change({ name: event.target.value })}
              />
            </label>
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
          </div>
          <ScheduleFields draft={draft} change={change} />
          <div className="target-row">
            <Stepper
              label="Per Day Target"
              value={draft.perDay}
              max={20}
              change={(perDay) => change({ perDay })}
            />
            <label>
              Start Date
              <input
                type="date"
                disabled={!!editing}
                required
                min={shiftDay(today, -3650)}
                max={shiftDay(today, 365)}
                value={draft.starts}
                onChange={(event) => change({ starts: event.target.value })}
              />
            </label>
            <Reminder draft={draft} change={change} />
          </div>
          <Preview habit={habit} today={today} phone={phone} sunday={sunday} error={error} />
          <Notes draft={draft} editing={editing} today={today} />
        </div>
        <footer>
          {!phone && (
            <button type="button" onClick={close}>
              Cancel
            </button>
          )}
          {retry ? (
            <button type="button" className="primary" onClick={retry}>
              Try Again
            </button>
          ) : (
            <button type="submit" className="primary" disabled={!ready}>
              {editing ? "Save Changes" : "Create Habit"}
            </button>
          )}
        </footer>
      </form>
    </Dialog>
  );
}
