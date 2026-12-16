import logo from "@web/assets/images/habits-icon.svg";
import {
  type Cadence,
  count,
  dateKey,
  description,
  done,
  due,
  frequencies,
  type Group,
  type Habit,
  monday,
  period,
  record,
  type Schedule,
  scheduleAt,
  scheduled,
  secureId,
  shiftDay,
  streak,
  success,
  undo,
  weeklyCount,
} from "@web/habits/model";
import { createSaveGate } from "@web/habits/save-gate";
import { load, type SaveResult, save, key as storageKey } from "@web/habits/storage";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

const groups: Group[] = ["Health", "Mind", "Home"];
const week = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const accents = ["#47735c", "#436b8d", "#815b89", "#a05c43"];

function format(
  day: string,
  options: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" }
) {
  return new Intl.DateTimeFormat("en", { timeZone: "UTC", ...options }).format(
    new Date(`${day}T12:00:00Z`)
  );
}
function number(value: number | null, suffix = "") {
  return value === null ? "—" : `${value}${suffix}`;
}
function Icon({
  name,
}: {
  name: "home" | "calendar" | "all" | "settings" | "plus" | "back" | "search";
}) {
  const paths = {
    home: (
      <>
        <path d="m3 11 9-8 9 8v9H3z" />
        <path d="M9 20v-6h6v6" />
      </>
    ),
    calendar: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M7 3v4M17 3v4M3 10h18" />
      </>
    ),
    all: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19" />
      </>
    ),
    plus: <path d="M12 4v16M4 12h16" />,
    back: <path d="m15 5-7 7 7 7" />,
    search: (
      <>
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 5 5" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}
function Heatmap({
  habits,
  today,
  onDay,
  selected,
}: {
  habits: Habit[];
  today: string;
  onDay?: (day: string) => void;
  selected?: string;
}) {
  const end = shiftDay(monday(today), 6);
  const days = Array.from({ length: 26 * 7 }, (_, i) => shiftDay(end, i - 26 * 7 + 1));
  return (
    <div className="heat-scroll">
      <div className="heatmap">
        {days.map((day) => {
          const eligible = habits.filter(
            (habit) => scheduleAt(habit, day)?.cadence !== "weekly" && scheduled(habit, day)
          );
          const complete = eligible.filter((habit) => done(habit, day)).length;
          const level = eligible.length ? Math.ceil((complete / eligible.length) * 3) : 0;
          const label = `${format(day)}: ${complete} of ${eligible.length} scheduled habits done`;
          return (
            <button
              key={day}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={selected === day}
              disabled={day > today || !onDay}
              onClick={() => onDay?.(day)}
              className={`heat-cell level-${level} ${day === today && !complete ? "today" : ""}`}
            />
          );
        })}
      </div>
    </div>
  );
}
function Week({
  habit,
  today,
  toggle,
}: {
  habit: Habit;
  today: string;
  toggle: (id: string, day: string) => void;
}) {
  return (
    <div className="week">
      {week.map((label, i) => {
        const day = shiftDay(monday(today), i);
        const isDone = done(habit, day);
        return (
          <button
            type="button"
            key={day}
            className={`week-day ${isDone ? "checked" : ""} ${day === today ? "current" : ""}`}
            disabled={day > today || !scheduleAt(habit, day) || habit.archived}
            title={`${format(day)}${isDone ? ": done" : ""}`}
            aria-label={`${isDone ? "Remove completion" : "Mark done"} for ${habit.name} on ${format(day)}`}
            onClick={(event) => {
              event.stopPropagation();
              toggle(habit.id, day);
            }}
          >
            {label.slice(0, 1)}
          </button>
        );
      })}
    </div>
  );
}
function scheduleChanged(previous: Schedule | undefined, next: Schedule): boolean {
  return (
    !previous ||
    previous.cadence !== next.cadence ||
    previous.target !== next.target ||
    previous.perDay !== next.perDay ||
    previous.days.join(",") !== next.days.join(",")
  );
}
function HabitForm({
  close,
  create,
  today,
  editing,
  notice,
}: {
  close: () => void;
  create: (habit: Habit) => void;
  today: string;
  editing: Habit | null;
  notice: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(editing?.name ?? "");
  const [group, setGroup] = useState<Group>(editing?.group ?? "Health");
  const initial = editing?.schedules.at(-1);
  const [cadence, setCadence] = useState<Cadence>(initial?.cadence ?? "daily");
  const [days, setDays] = useState<number[]>(initial?.days ?? [1, 2, 3, 4, 5]);
  const [target, setTarget] = useState(initial?.target ?? 3);
  const [perDay, setPerDay] = useState(initial?.perDay ?? 1);
  const [starts, setStarts] = useState(today);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || (cadence === "days" && !days.length)) return;
    const effective = editing
      ? editing.schedules[0].starts > today
        ? editing.schedules[0].starts
        : today
      : starts;
    const schedule = { starts: effective, cadence, days, target, perDay };
    if (editing) {
      const latest = editing.schedules.at(-1);
      const changed = scheduleChanged(latest, schedule);
      create({
        ...editing,
        name: name.trim(),
        group,
        schedules: changed
          ? [...editing.schedules.filter((item) => item.starts < effective), schedule]
          : editing.schedules,
      });
    } else {
      create({
        id: secureId(),
        name: name.trim(),
        group,
        schedules: [schedule],
        completions: [],
        archived: false,
      });
    }
  }
  return (
    <dialog
      ref={ref}
      className="habit-dialog"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <form onSubmit={submit}>
        <header className="dialog-head">
          <div>
            <span className="mobile-handle" />
            <h2>{editing ? "Edit Habit" : "New Habit"}</h2>
          </div>
          <button type="button" className="icon-button" aria-label="Close" onClick={close}>
            ×
          </button>
        </header>
        <div className="dialog-body">
          {notice && (
            <div role="alert" className="error-banner">
              {notice}
            </div>
          )}
          <div className="form-grid">
            <label>
              Name
              <input
                autoFocus
                required
                maxLength={120}
                placeholder="e.g. Exercise"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              Group
              <select value={group} onChange={(event) => setGroup(event.target.value as Group)}>
                {groups.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
          </div>
          <fieldset>
            <legend>How Often</legend>
            <div className="chips">
              {(
                [
                  ["daily", "Daily"],
                  ["alternate", "Every Other Day"],
                  ["days", "Days Of Week"],
                  ["weekly", "Times Per Week"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={cadence === value ? "selected" : ""}
                  aria-pressed={cadence === value}
                  onClick={() => setCadence(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          {cadence === "weekly" && (
            <div className="cadence-box">
              <button
                type="button"
                aria-label="Decrease weekly target"
                onClick={() => setTarget(Math.max(1, target - 1))}
              >
                −
              </button>
              <strong>{target}</strong>
              <button
                type="button"
                aria-label="Increase weekly target"
                onClick={() => setTarget(Math.min(7, target + 1))}
              >
                +
              </button>{" "}
              Times Each Week, Any Days
            </div>
          )}
          {cadence === "days" && (
            <div className="chips days">
              {week.map((label, i) => {
                const day = (i + 1) % 7;
                return (
                  <button
                    key={label}
                    type="button"
                    className={days.includes(day) ? "selected" : ""}
                    aria-pressed={days.includes(day)}
                    onClick={() =>
                      setDays(
                        days.includes(day) ? days.filter((item) => item !== day) : [...days, day]
                      )
                    }
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
          <label>
            Times Per Day
            <input
              type="number"
              min={1}
              max={20}
              required
              value={perDay}
              onChange={(event) => setPerDay(Number(event.target.value))}
            />
          </label>
          {!editing && (
            <label>
              Starts
              <input
                type="date"
                required
                min={shiftDay(today, -3650)}
                max={shiftDay(today, 365)}
                value={starts}
                onChange={(event) => setStarts(event.target.value)}
              />
            </label>
          )}
          {editing ? (
            <p className="note">
              Schedule changes take effect today. Earlier history keeps its original schedule.
            </p>
          ) : (
            <p className="note">
              Saved on this device only. Reminders and Taskies links will be available when those
              services are ready.
            </p>
          )}
        </div>
        <footer className="dialog-foot">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button
            className="primary"
            type="submit"
            disabled={!name.trim() || (cadence === "days" && !days.length)}
          >
            {editing ? "Save Changes" : "Create Habit"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
function AllList({
  view,
  filtered,
  active,
  group,
  setGroup,
  query,
  setQuery,
  selectHabit,
  today,
  toggle,
}: {
  view: string;
  filtered: Habit[];
  active: Habit[];
  group: string;
  setGroup: (value: string) => void;
  query: string;
  setQuery: (value: string) => void;
  selectHabit: (habit: Habit) => void;
  today: string;
  toggle: (id: string, day: string) => void;
}) {
  return (
    <section className="card all-card">
      <div className="section-heading">
        <h2>{view === "archived" ? "Archived" : "All Habits"}</h2>
        <span>
          {filtered.length} {view === "archived" ? "Archived" : "Active"}
        </span>
      </div>
      <div className="chips filter">
        {["All", ...groups].map((item) => (
          <button
            type="button"
            key={item}
            className={group === item ? "selected" : ""}
            onClick={() => setGroup(item)}
          >
            {item}
          </button>
        ))}
      </div>
      <label className="search-list">
        <span className="sr-only">Search Habits</span>
        <Icon name="search" />
        <input
          placeholder="Search Habits"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {filtered.length === 0 ? (
        <p className="empty">
          {active.length
            ? "No Habits Match Your Search."
            : "No Habits Yet. Create Your First Habit To Get Started."}
        </p>
      ) : (
        filtered.map((habit) => (
          <div className="all-row" key={habit.id}>
            <button type="button" className="habit-link" onClick={() => selectHabit(habit)}>
              <strong>{habit.name}</strong>
              <span>{description(habit)}</span>
            </button>
            <div className="all-week">
              <Week habit={habit} today={today} toggle={toggle} />
            </div>
            <strong>{number(success(habit, today), "%")}</strong>
          </div>
        ))
      )}
    </section>
  );
}
function DueRow({
  habit,
  today,
  selectHabit,
  toggle,
}: {
  habit: Habit;
  today: string;
  selectHabit: (habit: Habit) => void;
  toggle: (id: string, day: string) => void;
}) {
  const complete = done(habit, today);
  const currentStreak = streak(habit, today);
  const detail =
    currentStreak === null
      ? ` · ${weeklyCount(habit, today)} Of ${scheduleAt(habit, today)?.target ?? 0} This Week`
      : ` · ${currentStreak} Day Streak`;
  return (
    <div className="due-row">
      <button className="habit-link" type="button" onClick={() => selectHabit(habit)}>
        <strong>{habit.name}</strong>
        <span>
          {description(habit)}
          {detail}
        </span>
      </button>
      <div className="due-week">
        <Week habit={habit} today={today} toggle={toggle} />
      </div>
      <button
        type="button"
        className={`done-button ${complete ? "is-done" : ""}`}
        aria-label={`${complete ? "Undo" : "Mark done"} ${habit.name}`}
        onClick={() => toggle(habit.id, today)}
      >
        <span className="desktop">{complete ? "Done" : "Mark Done"}</span>
        <span className="mobile">{complete ? "✓" : ""}</span>
      </button>
    </div>
  );
}
function initialHabits() {
  try {
    return { ...load(), error: "" };
  } catch {
    return {
      habits: [] as Habit[],
      revision: null as string | null,
      error: "Your saved data could not be read. Changes are disabled to protect it.",
    };
  }
}
function initialAccent() {
  try {
    const stored = localStorage.getItem("habits.accent");
    return stored && accents.includes(stored) ? stored : accents[0];
  } catch {
    return accents[0];
  }
}
function currentHabit(path: string, habits: Habit[]): Habit | undefined {
  if (!path.startsWith("/habits/")) return undefined;
  try {
    return habits.find((habit) => habit.id === decodeURIComponent(path.slice(8)));
  } catch {
    return undefined;
  }
}
function currentView(path: string, habit: Habit | undefined): string {
  if (habit) return "detail";
  const views: Record<string, string> = {
    "/all": "all",
    "/calendar": "calendar",
    "/settings": "settings",
    "/archived": "archived",
  };
  return views[path] ?? "home";
}
function toggleHabit(habit: Habit, id: string, day: string, today: string): Habit {
  if (habit.id !== id) return habit;
  return done(habit, day) ? undo(habit, day, today) : record(habit, day, today);
}
function saveFailure(result: SaveResult): string | undefined {
  const messages: Partial<Record<SaveResult, string>> = {
    unavailable: "This Browser Cannot Safely Coordinate Tabs. Habits Are Read-Only Here.",
    error: "Unable To Save On This Device. Your Changes Were Not Saved.",
  };
  return messages[result];
}
function HomePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const today = dateKey();
  const [state, setState] = useState(initialHabits);
  const [dialog, setDialog] = useState(false);
  const [editing, setEditing] = useState<Habit | null>(null);
  const [group, setGroup] = useState("All");
  const [query, setQuery] = useState("");
  const [selectedDay, setSelectedDay] = useState(today);
  const [accent, setAccent] = useState(initialAccent);
  const [menu, setMenu] = useState(false);
  const habits = state.habits;
  const active = habits.filter((habit) => !habit.archived);
  const todayHabits = active.filter((habit) => due(habit, today));
  const completed = todayHabits.filter((habit) => done(habit, today)).length;
  const path = location.pathname;
  const current = currentHabit(path, habits);
  const view = currentView(path, current);
  const filtered = (view === "archived" ? habits.filter((habit) => habit.archived) : active).filter(
    (habit) =>
      (group === "All" || habit.group === group) &&
      habit.name.toLowerCase().includes(query.toLowerCase())
  );
  const best = Math.max(0, ...active.map((habit) => streak(habit, today) ?? 0));
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveGate] = useState(createSaveGate);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== storageKey && event.key !== null) return;
      try {
        setState({ ...load(), error: "" });
        setNotice("Changes From Another Tab Were Loaded.");
      } catch {
        setState((previous) => ({
          ...previous,
          error: "Saved data could not be read. Changes are disabled to protect it.",
        }));
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  async function update(next: Habit[]): Promise<boolean> {
    if (state.error) return false;
    return saveGate(async () => {
      setSaving(true);
      try {
        const result = await save(next, state.revision);
        const failure = saveFailure(result);
        if (failure) {
          setNotice(failure);
          return false;
        }
        try {
          setState({ ...load(), error: "" });
        } catch {
          setState((previous) => ({
            ...previous,
            error: "Saved data could not be read. Changes are disabled to protect it.",
          }));
          return false;
        }
        if (result === "uncertain") {
          setNotice(
            "The Save Could Not Be Confirmed. Latest Data Was Reloaded; Please Check It Before Retrying."
          );
          return false;
        }
        if (result === "conflict") {
          setNotice(
            "Habits Changed In Another Tab. The Latest Data Was Loaded; Please Retry Your Change."
          );
          return false;
        }
        setNotice("");
        return true;
      } finally {
        setSaving(false);
      }
    });
  }
  function toggle(id: string, day: string) {
    update(habits.map((habit) => toggleHabit(habit, id, day, today)));
  }
  function removeCompletion(id: string, day: string) {
    update(habits.map((habit) => (habit.id === id ? undo(habit, day, today) : habit)));
  }
  function selectHabit(habit: Habit) {
    navigate(`/habits/${encodeURIComponent(habit.id)}`);
  }
  function openView(target: string) {
    setMenu(false);
    setGroup("All");
    navigate(target);
  }
  const nav = [
    ["home", "Today", "/"],
    ["all", "All Habits", "/all"],
    ["calendar", "Calendar", "/calendar"],
    ["settings", "Settings", "/settings"],
  ] as const;
  const allList = (
    <AllList
      view={view}
      filtered={filtered}
      active={active}
      group={group}
      setGroup={setGroup}
      query={query}
      setQuery={setQuery}
      selectHabit={selectHabit}
      today={today}
      toggle={toggle}
    />
  );
  function renderHome() {
    return (
      <>
        <div className="page-head">
          <div>
            <p className="eyebrow">
              {format(today, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </p>
            <h1>
              <span className="desktop">
                Good{" "}
                {new Date().getHours() < 12
                  ? "Morning"
                  : new Date().getHours() < 18
                    ? "Afternoon"
                    : "Evening"}
              </span>
              <span className="mobile">Today</span>
            </h1>
          </div>
          <button
            type="button"
            className="primary desktop-new"
            onClick={() => {
              setEditing(null);
              setDialog(true);
            }}
          >
            <Icon name="plus" /> New Habit
          </button>
        </div>
        <div className="stats">
          <div className="card stat">
            <span>Done Today</span>
            <strong>
              {completed} <small>Of {todayHabits.length}</small>
            </strong>
            <div className="progress">
              <i
                style={{
                  width: `${todayHabits.length ? (completed / todayHabits.length) * 100 : 0}%`,
                }}
              />
            </div>
          </div>
          <div className="card stat">
            <span>This Week</span>
            <strong>
              {active.reduce(
                (sum, habit) => sum + period(habit, monday(today), today).completions,
                0
              )}{" "}
              <small>Completions</small>
            </strong>
            <small>Across All Habits</small>
          </div>
          <div className="card stat">
            <span>Active Habits</span>
            <strong>{active.length}</strong>
            <small>On This Device</small>
          </div>
          <div className="card stat">
            <span>Longest Active Streak</span>
            <strong>{best} Days</strong>
            <small>Scheduled-Day Habits</small>
          </div>
        </div>
        <div className="dashboard">
          <div className="dashboard-main">
            <section className="card due-card">
              <div className="section-heading">
                <h2>Due Today</h2>
                <span>
                  {format(monday(today), { month: "short", day: "numeric" })} To{" "}
                  {format(shiftDay(monday(today), 6), { month: "short", day: "numeric" })}
                </span>
              </div>
              {todayHabits.length ? (
                todayHabits.map((habit) => (
                  <DueRow
                    key={habit.id}
                    habit={habit}
                    today={today}
                    selectHabit={selectHabit}
                    toggle={toggle}
                  />
                ))
              ) : (
                <p className="empty">Nothing Due Today. Add A Habit To Begin.</p>
              )}
            </section>
            {active.some((habit) => !due(habit, today)) && (
              <section className="mobile not-due">
                <h3>Not Due Today</h3>
                <div className="card">
                  {active
                    .filter((habit) => !due(habit, today))
                    .map((habit) => (
                      <button
                        className="not-due-row"
                        key={habit.id}
                        type="button"
                        onClick={() => selectHabit(habit)}
                      >
                        {habit.name}
                        <span>{description(habit)}</span>
                      </button>
                    ))}
                </div>
              </section>
            )}
            <section className="card activity-card">
              <div className="section-heading">
                <h2>Last 26 Weeks</h2>
                <span>Each Square Is One Day</span>
              </div>
              <Heatmap
                habits={active}
                today={today}
                selected={selectedDay}
                onDay={setSelectedDay}
              />
              <div className="legend">
                Scheduled Habits Done: <i className="level-0" /> None <i className="level-1" /> Some{" "}
                <i className="level-2" /> Most <i className="level-3" /> All <i className="today" />{" "}
                Today
              </div>
              <div className="day-info">
                <strong>
                  {format(selectedDay, { weekday: "short", month: "short", day: "numeric" })}
                </strong>
                <span>
                  {
                    active.filter(
                      (habit) =>
                        scheduleAt(habit, selectedDay)?.cadence !== "weekly" &&
                        scheduled(habit, selectedDay) &&
                        done(habit, selectedDay)
                    ).length
                  }{" "}
                  Of{" "}
                  {
                    active.filter(
                      (habit) =>
                        scheduleAt(habit, selectedDay)?.cadence !== "weekly" &&
                        scheduled(habit, selectedDay)
                    ).length
                  }{" "}
                  Scheduled Done
                </span>
              </div>
              <p className="note">Weekly targets are excluded from the day-based activity map.</p>
            </section>
          </div>
          <div className="dashboard-aside">{allList}</div>
        </div>
      </>
    );
  }
  function renderAll() {
    return (
      <>
        <div className="page-head">
          <div>
            <p className="eyebrow">Your Habits</p>
            <h1>{view === "all" ? "All Habits" : "Archived"}</h1>
          </div>
          <button
            type="button"
            className="primary desktop-new"
            onClick={() => {
              setEditing(null);
              setDialog(true);
            }}
          >
            <Icon name="plus" /> New Habit
          </button>
        </div>
        {allList}
      </>
    );
  }
  function renderCalendar() {
    return (
      <>
        <div className="page-head">
          <div>
            <p className="eyebrow">Your Progress</p>
            <h1>Calendar</h1>
          </div>
        </div>
        <section className="card activity-card">
          <div className="section-heading">
            <h2>Last 26 Weeks</h2>
            <span>Choose A Day</span>
          </div>
          <Heatmap habits={active} today={today} selected={selectedDay} onDay={setSelectedDay} />
          <div className="day-info">
            <strong>{format(selectedDay)}</strong>
            <span>
              {active.reduce((sum, habit) => sum + count(habit, selectedDay), 0)} Completions
            </span>
          </div>
          {active
            .filter((habit) => !!scheduleAt(habit, selectedDay))
            .map((habit) => (
              <div className="due-row" key={habit.id}>
                <button type="button" className="habit-link" onClick={() => selectHabit(habit)}>
                  <strong>{habit.name}</strong>
                  <span>{description(habit)}</span>
                </button>
                <button
                  type="button"
                  className={done(habit, selectedDay) ? "is-done" : ""}
                  onClick={() => toggle(habit.id, selectedDay)}
                >
                  {done(habit, selectedDay) ? "Done" : "Mark Done"}
                </button>
              </div>
            ))}
        </section>
      </>
    );
  }
  function renderDetail(current: Habit) {
    return (
      <>
        <button type="button" className="back" onClick={() => navigate(-1)}>
          <Icon name="back" /> All Habits
        </button>
        <div className="page-head">
          <div>
            <p className="eyebrow">
              {current.group} · {description(current)}
            </p>
            <h1>{current.name}</h1>
          </div>
          <div className="head-actions">
            <button
              type="button"
              onClick={() => {
                setEditing(current);
                setDialog(true);
              }}
            >
              Edit
            </button>
            <button
              type="button"
              onClick={async () => {
                const saved = await update(
                  habits.map((habit) =>
                    habit.id === current.id ? { ...habit, archived: !habit.archived } : habit
                  )
                );
                if (saved) navigate(current.archived ? "/all" : "/archived");
              }}
            >
              {current.archived ? "Restore" : "Archive"}
            </button>
            {!current.archived && (
              <button
                type="button"
                className="primary"
                onClick={() => toggle(current.id, today)}
                disabled={!scheduleAt(current, today)}
              >
                {done(current, today) ? "Undo Today" : "Mark Done"}
              </button>
            )}
          </div>
        </div>
        <div className="stats detail-stats">
          <div className="card stat">
            <span>Current Streak</span>
            <strong>{number(streak(current, today), " Days")}</strong>
          </div>
          <div className="card stat">
            <span>Total Completions</span>
            <strong>{current.completions.length}</strong>
          </div>
          <div className="card stat">
            <span>Success</span>
            <strong>{number(success(current, today), "%")}</strong>
          </div>
          <div className="card stat">
            <span>This Week</span>
            <strong>{period(current, monday(today), today).completions}</strong>
          </div>
        </div>
        <section className="card activity-card detail-activity">
          <div className="section-heading">
            <h2>Activity History</h2>
            <span>
              <span className="desktop">Last 26 Weeks</span>
              <span className="mobile">Last 18 Weeks</span>
            </span>
          </div>
          <Heatmap habits={[current]} today={today} selected={selectedDay} onDay={setSelectedDay} />
          <div className="day-info">
            <strong>{format(selectedDay)}</strong>
            {!current.archived && count(current, selectedDay) > 0 && (
              <button type="button" onClick={() => removeCompletion(current.id, selectedDay)}>
                Undo Last
              </button>
            )}
            {!current.archived && (
              <button
                type="button"
                disabled={selectedDay > today || !scheduleAt(current, selectedDay)}
                onClick={() =>
                  update(
                    habits.map((habit) =>
                      habit.id === current.id ? record(habit, selectedDay, today) : habit
                    )
                  )
                }
              >
                Add Completion ({count(current, selectedDay)} Done)
              </button>
            )}
          </div>
          {scheduleAt(current, today)?.cadence === "weekly" && (
            <p className="note">Daily success and streaks are not shown for weekly targets.</p>
          )}
        </section>
        <section className="card activity-card">
          <h2>Completion Totals</h2>
          <div className="period-grid">
            {(() => {
              const year = Number(today.slice(0, 4));
              const month = Number(today.slice(5, 7));
              const monthStart = `${today.slice(0, 7)}-01`;
              const quarterStart = `${year}-${String(Math.floor((month - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
              return [
                ["Week", monday(today)],
                ["Month", monthStart],
                ["Quarter", quarterStart],
                ["Year", `${year}-01-01`],
              ].map(([label, start]) => {
                const result = period(current, start, today);
                return (
                  <div key={label}>
                    <span>{label}</span>
                    <strong>{result.completions}</strong>
                    {(label === "Month" || label === "Year") && (
                      <small>
                        {result.success === null
                          ? "Success Unavailable"
                          : `${result.success}% Success`}
                      </small>
                    )}
                  </div>
                );
              });
            })()}
          </div>
          <p className="note">
            Totals count all completion events. Success uses scheduled days and is unavailable for
            weekly targets.
          </p>
        </section>
        <section className="card activity-card">
          <h2>Frequency By Day</h2>
          <div className="frequency">
            {frequencies(current).map((value, index, values) => (
              <div key={week[index]}>
                <span>{value}</span>
                <div className="frequency-track">
                  <i
                    style={{
                      height: `${Math.max(2, (value / Math.max(1, ...values)) * 100)}%`,
                    }}
                  />
                </div>
                <span>{week[index]}</span>
              </div>
            ))}
          </div>
        </section>
        <section className="card activity-card">
          <h2>Recent Completions</h2>
          {current.completions.length ? (
            [...current.completions]
              .sort(
                (a, b) => b.day.localeCompare(a.day) || b.recordedAt.localeCompare(a.recordedAt)
              )
              .slice(0, 8)
              .map((event) => (
                <div className="recent-row" key={event.id}>
                  <span>
                    {format(event.day, {
                      weekday: "long",
                      month: "long",
                      day: "numeric",
                      year: "numeric",
                    })}
                  </span>
                  <span>Recorded {new Date(event.recordedAt).toLocaleString()}</span>
                </div>
              ))
          ) : (
            <p className="empty">No Completions Yet.</p>
          )}
        </section>
      </>
    );
  }
  function renderSettings() {
    return (
      <>
        <div className="page-head">
          <div>
            <p className="eyebrow">Your Preferences</p>
            <h1>Settings</h1>
          </div>
        </div>
        <section className="card settings-card">
          <h2>Appearance</h2>
          <p>Accent Colour</p>
          <div className="swatches">
            {accents.map((colour) => (
              <button
                key={colour}
                type="button"
                style={{ background: colour }}
                aria-label={`Choose ${colour} accent`}
                aria-pressed={accent === colour}
                onClick={() => {
                  setAccent(colour);
                  try {
                    localStorage.setItem("habits.accent", colour);
                  } catch {
                    /* Preference remains active for this session. */
                  }
                }}
              >
                {accent === colour ? "✓" : ""}
              </button>
            ))}
          </div>
        </section>
        <section className="card settings-card">
          <h2>Data</h2>
          <p>
            Habits and completions are saved locally in this browser or app. They do not sync across
            devices yet.
          </p>
          <button
            type="button"
            onClick={() => {
              const data = new Blob([JSON.stringify(habits, null, 2)], {
                type: "application/json",
              });
              const url = URL.createObjectURL(data);
              const link = document.createElement("a");
              link.href = url;
              link.download = "habits.json";
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            Export Habits
          </button>
        </section>
        <section className="card settings-card">
          <h2>Reminders</h2>
          <p>Notifications Are Not Available Yet.</p>
          <button type="button" disabled>
            Set Reminder
          </button>
        </section>
        <section className="card settings-card">
          <h2>Linked Apps</h2>
          <p>Taskies And Milestones Connections Are Not Available Yet.</p>
          <button type="button" disabled>
            Connect Taskies
          </button>
        </section>
      </>
    );
  }
  return (
    <div className="app" aria-busy={saving} style={{ "--accent": accent } as React.CSSProperties}>
      {saving && (
        <span role="status" className="sr-only">
          Saving Changes
        </span>
      )}
      <fieldset disabled={saving} className="save-guard">
        <legend className="sr-only">Habits Controls</legend>
        <aside className="sidebar">
          <button type="button" className="brand" onClick={() => openView("/")}>
            <img src={logo} alt="" />
            <span>Habits</span>
          </button>
          <label className="sidebar-search">
            <Icon name="search" />
            <span className="sr-only">Search Habits</span>
            <input
              placeholder="Search"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (path !== "/all") navigate("/all");
              }}
            />
          </label>
          <nav className="side-nav" aria-label="Main Navigation">
            <button
              type="button"
              className={view === "home" ? "active" : ""}
              onClick={() => openView("/")}
            >
              <Icon name="home" /> Home
            </button>
            <button
              type="button"
              className={view === "calendar" ? "active" : ""}
              onClick={() => openView("/calendar")}
            >
              <Icon name="calendar" /> Calendar
            </button>
            <p>Groups</p>
            {groups.map((item, index) => (
              <button
                type="button"
                key={item}
                onClick={() => {
                  setGroup(item);
                  navigate("/all");
                }}
              >
                <i className={`dot dot-${index}`} />
                {item}
                <span>{active.filter((habit) => habit.group === item).length}</span>
              </button>
            ))}
          </nav>
          <div className="side-bottom">
            {menu && (
              <div className="side-menu">
                <button type="button" onClick={() => openView("/settings")}>
                  Settings
                </button>
                <button type="button" onClick={() => openView("/archived")}>
                  Archived
                </button>
                <button type="button" disabled>
                  Help (Unavailable)
                </button>
                <button type="button" disabled>
                  Sign Out (Unavailable)
                </button>
              </div>
            )}
            <div className="profile">
              <span className="avatar">H</span>
              <span>Local Profile</span>
              <button
                type="button"
                aria-label="Open Account Menu"
                aria-expanded={menu}
                onClick={() => setMenu(!menu)}
              >
                •••
              </button>
            </div>
          </div>
        </aside>
        <main className="content">
          <div className="local-banner">
            Your Habits Are Stored On This Device. Sync Is Not Connected.
          </div>
          {notice && (
            <div role="status" className="error-banner">
              {notice}
            </div>
          )}
          {state.error && (
            <div role="alert" className="error-banner">
              {state.error}
            </div>
          )}
          {view === "home" && renderHome()}
          {(view === "all" || view === "archived") && renderAll()}
          {view === "calendar" && renderCalendar()}
          {view === "detail" && current && renderDetail(current)}
          {view === "settings" && renderSettings()}
        </main>
        <button
          type="button"
          className="primary floating mobile"
          onClick={() => {
            setEditing(null);
            setDialog(true);
          }}
        >
          <Icon name="plus" /> New Habit
        </button>
        <nav className="bottom-nav mobile" aria-label="Mobile Navigation">
          {nav.map(([name, label, target]) => (
            <button
              type="button"
              key={target}
              className={view === name || (name === "home" && view === "home") ? "active" : ""}
              onClick={() => openView(target)}
            >
              <Icon name={name} />
              <span>{label}</span>
            </button>
          ))}
        </nav>
        {dialog && (
          <HabitForm
            today={today}
            editing={editing}
            notice={notice}
            close={() => setDialog(false)}
            create={async (habit) => {
              if (
                editing &&
                JSON.stringify(habits.find((item) => item.id === editing.id)) !==
                  JSON.stringify(editing)
              ) {
                setNotice(
                  "This Habit Changed In Another Tab. Close And Reopen The Editor To Review It."
                );
                return;
              }
              const saved = await update(
                editing
                  ? habits.map((item) => (item.id === habit.id ? habit : item))
                  : [...habits, habit]
              );
              if (saved) setDialog(false);
            }}
          />
        )}
      </fieldset>
    </div>
  );
}
export default HomePage;
