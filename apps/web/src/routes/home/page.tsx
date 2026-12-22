import { type Account, AccountGate } from "@web/auth/AccountGate";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { dateKey, done, due, type Habit, record, undo, weekday } from "@web/habits/model";
import {
  colours,
  exportFile,
  localDay,
  type Preferences,
  preferenceKey,
  preferences,
} from "@web/habits/preferences";
import { draftConflict } from "@web/habits/save-gate";
import { key as storageKey } from "@web/habits/storage";
import { Calendar } from "@web/routes/home/Calendar";
import { AllHabits, Dashboard } from "@web/routes/home/Dashboard";
import { Detail } from "@web/routes/home/Detail";
import { type Change, format, quantity } from "@web/routes/home/display";
import HabitForm from "@web/routes/home/HabitForm";
import { Icon } from "@web/routes/home/Icon";
import { Navigation } from "@web/routes/home/Navigation";
import { Settings } from "@web/routes/home/Settings";
import { useHabits } from "@web/routes/home/useHabits";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";

function currentHabit(path: string, habits: Habit[]): Habit | undefined {
  if (!path.startsWith("/habits/")) return undefined;
  try {
    const id = decodeURIComponent(path.slice(8));
    return habits.find((habit) => habit.id === id);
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
const titles: Record<string, string> = {
  detail: "Habit Details",
  all: "All Habits",
  calendar: "Calendar",
  settings: "Settings",
  archived: "Archived Habits",
};

function OptionsDialog({
  help,
  options,
  update,
  close,
}: {
  help: boolean;
  options: Preferences;
  update: (patch: Partial<Preferences>) => void;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = dialog.current;
    modal?.showModal();
    return () => modal?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      className="card options-dialog"
      aria-labelledby="options-title"
      onCancel={close}
    >
      <div className="between">
        <h2 id="options-title">{help ? "Habits Help" : "Customize Home"}</h2>
        <button type="button" className="plain" onClick={close} aria-label="Close">
          ×
        </button>
      </div>
      {help ? (
        <div className="stack">
          <p>
            Use New Habit to pick a schedule. Mark it done once for each completion. Weekly targets
            count separate days that reach the daily goal.
          </p>
          <p>
            To correct a past day, select its date in Calendar and use Add Completion or Undo Last.
            Future days stay locked.
          </p>
          <p>
            {import.meta.env.HABITS_SERVER
              ? "Your habits are saved to your account. You can export a copy from Settings."
              : "Habits are saved on this device. You can export a copy from Settings. Clearing browser or app data removes local habits."}
          </p>
        </div>
      ) : (
        <>
          <label className="pair">
            Progress Summary
            <input
              type="checkbox"
              checked={options.showStats}
              onChange={(event) => update({ showStats: event.target.checked })}
            />
          </label>
          <label className="pair">
            Activity Map
            <input
              type="checkbox"
              checked={options.showActivity}
              onChange={(event) => update({ showActivity: event.target.checked })}
            />
          </label>
          <label className="pair">
            History
            <select
              value={options.weeks}
              disabled={!options.showActivity}
              onChange={(event) => update({ weeks: event.target.value === "26" ? 26 : 53 })}
            >
              <option value="26">Last 26 Weeks</option>
              <option value="53">Last 365 Days</option>
            </select>
          </label>
        </>
      )}
      <button className="primary" type="button" onClick={close}>
        Done
      </button>
    </dialog>
  );
}

function Reminders({
  active,
  now,
  today,
  options,
}: {
  active: Habit[];
  now: Date;
  today: string;
  options: Preferences;
}) {
  const [dismissed, setDismissed] = useState("");
  const unfinished = active.filter((habit) => due(habit, today) && !done(habit, today));
  const hour = now.getHours();
  const time = now.toTimeString().slice(0, 5);
  const messages = unfinished.filter((habit) => habit.reminder === time).map((habit) => habit.name);
  if (unfinished.length && options.morning && hour === 7)
    messages.push(`${quantity(unfinished.length, "Habit")} Due Today`);
  if (unfinished.length && options.atRisk && hour === 20)
    messages.push(`${quantity(unfinished.length, "Habit")} Still Open`);
  if (options.review && weekday(today) === 0 && hour === 18)
    messages.push("Time For Your Weekly Review");
  const key = [today, ...messages].join("|");
  if (!messages.length || key === dismissed) return null;
  return (
    <div role="status" className="between card reminder">
      <strong>{messages.join(" · ")}</strong>
      <button type="button" onClick={() => setDismissed(key)}>
        Dismiss
      </button>
    </div>
  );
}

type Modal = "help" | "customize" | { habit: Habit | null; day: string } | null;

function greeting(now: Date, name: string) {
  const hour = now.getHours();
  const salutation = hour < 12 ? "Good Morning" : hour < 18 ? "Good Afternoon" : "Good Evening";
  const first = name.trim().split(/\s+/)[0];
  return first ? `${salutation}, ${first}` : salutation;
}

function selectedDate(day: unknown, today: string) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day) || day > today) return today;
  const value = new Date(day);
  return Number.isFinite(value.getTime()) && value.toISOString().startsWith(day) ? day : today;
}

function PhoneSearch({
  query,
  search,
  focus,
}: {
  query: string;
  search: (query: string) => void;
  focus: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (focus) field.current?.focus();
  }, [focus]);
  return (
    <label className="search-box">
      <Icon name="search" />
      <input
        ref={field}
        aria-label="Search Habits"
        placeholder="Search Habits"
        type="search"
        value={query}
        onChange={(event) => search(event.target.value)}
      />
    </label>
  );
}

function StorageError({ error, notify }: { error: string; notify: (message: string) => void }) {
  function download() {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) exportFile("habits-local.json", saved, "application/json");
      else notify("No Local File Available.");
    } catch {
      notify("Unable To Read Local Storage.");
    }
  }
  return (
    <div role="alert" className="error-banner">
      <p>{error}</p>
      <button type="button" onClick={download}>
        Download Saved Data
      </button>
    </div>
  );
}

export default function HomePage() {
  return (
    <AccountGate>
      {(account) => <Home key={account?.id ?? "local"} account={account} />}
    </AccountGate>
  );
}

function Home({ account }: { account: Account }) {
  const { habits, error, notice, setNotice, saving, retry, update } = useHabits(account);
  const key = account ? `${preferenceKey}.${account.id}` : preferenceKey;
  const [options, setPreferences] = useState(() => preferences(key));
  const [now, setNow] = useState(() => new Date());
  const [phone, setPhone] = useState(() => matchMedia("(max-width: 700px)").matches);
  const [modal, setModal] = useState<Modal>(null);
  const draft = typeof modal === "object" ? modal : null;
  const [group, setGroup] = useState("All");
  const [query, setQuery] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const path = location.pathname;
  const current = currentHabit(path, habits);
  const view = currentView(path, current);
  const today = dateKey(localDay(now, options.dayEnd));
  const active = useMemo(() => habits.filter((habit) => !habit.archived), [habits]);
  const archived = view === "archived";
  useEffect(() => {
    const media = matchMedia("(max-width: 700px)");
    function resize() {
      setPhone(media.matches);
    }
    function tick() {
      setNow(new Date());
    }
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) setPreferences(preferences(key));
    }
    const timer = window.setInterval(tick, 30000);
    media.addEventListener("change", resize);
    window.addEventListener("storage", sync);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      media.removeEventListener("change", resize);
      window.removeEventListener("storage", sync);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [key]);
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !modal && !phone) {
        event.preventDefault();
        document.getElementById("side-search")?.focus();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [modal, phone]);
  useEffect(() => {
    if (path) window.scrollTo(0, 0);
    setModal(null);
  }, [path]);
  function setOptions(patch: Partial<Preferences>) {
    const next = { ...options, ...patch };
    setPreferences(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      setNotice("Preferences Could Only Be Applied For This Session.");
    }
  }
  function go(target: string, filter = "All") {
    setGroup(filter);
    setQuery("");
    navigate(target);
  }
  const open = useCallback(
    (habit: Habit) => {
      navigate(`/habits/${encodeURIComponent(habit.id)}`, {
        state: { origin: path.startsWith("/habits/") ? "/all" : path },
      });
    },
    [navigate, path]
  );
  function editor(habit: Habit | null) {
    const opened = new Date();
    setNow(opened);
    setNotice("");
    setModal({ habit, day: dateKey(localDay(opened, options.dayEnd)) });
  }
  function currentDay(day: string) {
    const time = new Date();
    if (dateKey(localDay(time, options.dayEnd)) === day) return true;
    setNow(time);
    return false;
  }

  async function submit(habit: Habit) {
    if (!draft) return;
    if (!currentDay(draft.day)) {
      setNotice("The Day Changed. Close And Reopen The Editor To Review It.");
      return;
    }
    const editing = draft.habit;
    const conflict = draftConflict(habits, editing, habit.id);
    if (conflict) {
      setNotice(
        conflict === "saved"
          ? "Already Saved. Close And Review This Habit."
          : "This Habit Changed In Another Tab. Close And Reopen The Editor To Review It."
      );
      return;
    }
    const saved = await update(
      editing ? habits.map((item) => (item.id === habit.id ? habit : item)) : [...habits, habit]
    );
    if (!saved) return;
    setModal(null);
    if (!editing) {
      setQuery("");
      setGroup("All");
    }
  }
  const change: Change = (habit, day, action) => {
    if (!currentDay(today)) {
      setNotice("The Day Changed. Review Today And Retry Your Change.");
      return;
    }
    const next = action === "add" ? record(habit, day, today) : undo(habit, day, today);
    if (next !== habit) void update(habits.map((item) => (item.id === habit.id ? next : item)));
  };
  async function archive(habit: Habit) {
    if (
      await update(
        habits.map((item) =>
          item.id === habit.id ? { ...habit, archived: !habit.archived } : item
        )
      )
    )
      go(habit.archived ? "/all" : "/archived");
  }
  const newHabit = (
    <button
      type="button"
      className="primary new-habit"
      aria-label="New Habit"
      onClick={() => editor(null)}
    >
      <Icon name="plus" />
      <span>New Habit</span>
    </button>
  );
  const title = draft ? (draft.habit ? "Edit Habit" : "New Habit") : titles[view];
  const help = () => setModal("help");
  function directory() {
    const items = archived ? habits.filter((habit) => habit.archived) : active;
    return (
      <div className="directory">
        <header className="page-head">
          <div>
            <p>
              {items.length} {archived ? "Archived" : "Active"}
            </p>
            <h1>{titles[view]}</h1>
          </div>
          {!archived && newHabit}
        </header>
        {phone && (
          <PhoneSearch query={query} search={setQuery} focus={location.state?.search === true} />
        )}
        <AllHabits
          habits={items}
          today={today}
          archived={archived}
          group={group}
          setGroup={setGroup}
          query={query}
          open={open}
        />
      </div>
    );
  }

  function home() {
    return (
      <>
        <header className="page-head">
          <div>
            <p>
              {format(today, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: phone ? undefined : "numeric",
              })}
            </p>
            <h1>{phone ? "Today" : greeting(now, account?.displayName ?? options.name)}</h1>
          </div>
          {phone ? (
            <button
              type="button"
              className="square"
              aria-label="Search Habits"
              onClick={() => {
                setGroup("All");
                setQuery("");
                navigate("/all", { state: { search: true } });
              }}
            >
              <Icon name="search" />
            </button>
          ) : (
            <div className="actions">
              <button type="button" onClick={() => setModal("customize")}>
                Customize Home
              </button>
              {newHabit}
            </div>
          )}
        </header>
        <Dashboard
          habits={active}
          today={today}
          open={open}
          change={change}
          options={options}
          group={group}
          setGroup={setGroup}
          create={() => editor(null)}
          calendar={(day) => navigate("/calendar", { state: { day } })}
        />
        {phone && <div className="floating">{newHabit}</div>}
      </>
    );
  }

  function content() {
    if (view === "calendar")
      return (
        <Calendar
          today={today}
          selected={selectedDate(location.state?.day, today)}
          setDate={(day) => navigate("/calendar", { replace: true, state: { day } })}
          sunday={options.weekStart === "Sunday"}
          habits={active}
          open={open}
          change={change}
          phone={phone}
        />
      );
    if (current)
      return (
        <Detail
          key={current.id}
          habit={current}
          active={active}
          today={today}
          phone={phone}
          open={open}
          change={change}
          edit={() => editor(current)}
          archive={() => archive(current)}
          back={() => {
            if (phone && location.state?.origin) navigate(-1);
            else go(current.archived ? "/archived" : "/");
          }}
          all={() => go("/all")}
        />
      );
    if (view === "settings")
      return (
        <Settings
          account={account}
          habits={habits}
          options={options}
          setOptions={setOptions}
          archived={() => go("/archived")}
          help={help}
        />
      );
    return view === "all" || archived ? directory() : home();
  }

  return (
    <div
      className="app"
      data-density={options.density}
      data-theme={options.theme}
      data-accent={options.accent}
      style={{ "--accent": colours[options.accent] } as CSSProperties}
      aria-busy={saving}
    >
      <PageTitle page={title} />
      {saving && (
        <span role="status" className="sr-only">
          Saving Changes
        </span>
      )}
      <fieldset className="save-guard" disabled={saving}>
        <legend className="sr-only">Habits Controls</legend>
        <Navigation
          view={view}
          phone={phone}
          active={active}
          account={account}
          name={account?.displayName ?? options.name}
          group={group}
          query={query}
          go={go}
          help={help}
          search={(value) => {
            setQuery(value);
            if (view !== "all" && !archived) {
              setGroup("All");
              navigate("/all");
            }
          }}
        />
        <main className="content">
          {notice && !modal && (
            <div role="status" className="error-banner between">
              {notice}
              <button type="button" onClick={() => setNotice("")}>
                Dismiss
              </button>
            </div>
          )}
          {error ? (
            account ? (
              <div className="error-banner" role="alert">
                <p>{error}</p>
                <div className="actions">
                  <button type="button" onClick={retry}>
                    Try Again
                  </button>
                  <button type="button" onClick={account.signOut}>
                    Sign Out
                  </button>
                </div>
              </div>
            ) : (
              <StorageError error={error} notify={setNotice} />
            )
          ) : (
            <>
              <Reminders active={active} now={now} today={today} options={options} />
              {content()}
            </>
          )}
        </main>
        {draft && (
          <HabitForm
            today={draft.day}
            editing={draft.habit}
            create={submit}
            notice={error || notice}
            close={() => setModal(null)}
          />
        )}
        {(modal === "help" || modal === "customize") && (
          <OptionsDialog
            help={modal === "help"}
            options={options}
            update={setOptions}
            close={() => setModal(null)}
          />
        )}
      </fieldset>
    </div>
  );
}
