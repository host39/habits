import { type Account, AccountGate } from "@web/auth/AccountGate";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { DefaultLoading } from "@web/components/Suspense/DefaultLoading";
import { atRisk, dateKey, done, due, type Habit, weekday } from "@web/habits/model";
import {
  colours,
  exportFile,
  localDay,
  type Preferences,
  preferenceKey,
  preferences,
  reached,
} from "@web/habits/preferences";
import { draftConflict } from "@web/habits/save-gate";
import { key as storageKey } from "@web/habits/storage";
import { blocksSync } from "@web/habits/vault";
import { DayDialog } from "@web/routes/home/DayDialog";
import { Detail } from "@web/routes/home/Detail";
import { Dialog } from "@web/routes/home/Dialog";
import { type Change, cadence, isDue, quantity } from "@web/routes/home/display";
import HabitForm from "@web/routes/home/HabitForm";
import { type HomeProps, TrackerHome } from "@web/routes/home/Home";
import { PhoneToday, PhoneTracker } from "@web/routes/home/Phone";
import { type Selection, YearPlanner } from "@web/routes/home/Planner";
import { Search, SearchDialog } from "@web/routes/home/Search";
import { Settings } from "@web/routes/home/Settings";
import { TabBar, TopBar } from "@web/routes/home/TopBar";
import { useHabits } from "@web/routes/home/useHabits";
import { type CSSProperties, lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import "@web/assets/styles/home.css";

const Unlock = import.meta.env.HABITS_SERVER ? lazy(() => import("@web/routes/home/Unlock")) : null;

function currentHabit(path: string, habits: Habit[]): Habit | undefined {
  if (!path.startsWith("/habits/")) return undefined;
  try {
    const id = decodeURIComponent(path.slice(8));
    return habits.find((habit) => habit.id === id);
  } catch {
    return undefined;
  }
}
const views: Record<string, string> = {
  "/calendar": "calendar",
  "/settings": "settings",
  "/archived": "archived",
};
function currentView(path: string, habit: Habit | undefined, phone: boolean): string {
  if (habit) return "detail";
  // The desktop home already holds the tracker, and its search is a dialog.
  if (phone && (path === "/tracker" || path === "/search")) return path.slice(1);
  return views[path] ?? "home";
}
const titles: Record<string, string> = {
  detail: "Habit Details",
  tracker: "Tracker",
  search: "Search",
  calendar: "Calendar",
  settings: "Settings",
  archived: "Archived Habits",
};

function Help({ close }: { close: () => void }) {
  return (
    <Dialog title="Habits Help" className="help-dialog" close={close}>
      <div className="dialog-body">
        <p>
          Use New Habit to pick a schedule. Select today’s square or the check box to mark a habit
          done, and select it again to undo. Weekly goals count separate days that reach the daily
          target.
        </p>
        <p>To correct a past day, select its square. Future days stay locked.</p>
        <p>
          {import.meta.env.HABITS_SERVER
            ? "Your habits are saved to your account. You can export a copy from Settings."
            : "Clearing browser or app data removes local habits. In Settings, choose Download JSON first. Use Import JSON to restore habits and completions from that file."}
        </p>
      </div>
    </Dialog>
  );
}

function reminders(active: Habit[], now: Date, today: string, options: Preferences) {
  const { morning, atRisk: risk, review } = options;
  const messages = active
    .filter((habit) => habit.reminder && reached(habit.reminder, now))
    .filter((habit) => due(habit, today) && !done(habit, today))
    .map((habit) => habit.name);
  const open = active.filter((habit) => isDue(habit, today) && !done(habit, today)).length;
  if (open && morning.on && reached(morning.time, now))
    messages.push(`${quantity(open, "Habit")} Due Today`);
  const risky = active.filter((habit) => atRisk(habit, today)).length;
  if (risky && risk.on && reached(risk.time, now))
    messages.push(`${quantity(risky, "Streak")} At Risk Tonight`);
  if (review.on && weekday(today) === review.day && reached(review.time, now))
    messages.push("Time For Your Weekly Review");
  return messages;
}
function Reminders({ messages, today }: { messages: string[]; today: string }) {
  const [dismissed, setDismissed] = useState("");
  const key = [today, ...messages].join("|");
  if (!messages.length || key === dismissed) return null;
  return (
    <div role="status" className="banner">
      <strong>{messages.join(" · ")}</strong>
      <button type="button" onClick={() => setDismissed(key)}>
        Dismiss
      </button>
    </div>
  );
}

function Archived({ habits, open }: { habits: Habit[]; open: (habit: Habit) => void }) {
  return (
    <section aria-label="Archived Habits">
      <header className="page-head compact">
        <h1>Archived Habits</h1>
        <span className="mono">{habits.length} Archived</span>
      </header>
      {habits.map((habit) => (
        <button
          type="button"
          className="habit-name archived-row"
          key={habit.id}
          onClick={() => open(habit)}
        >
          <span>
            <strong>{habit.name}</strong>
            <small>{cadence(habit)}</small>
          </span>
          <span className="mono">{quantity(habit.completions.length, "Completion")}</span>
        </button>
      ))}
      {!habits.length && <p className="empty">No Archived Habits</p>}
    </section>
  );
}

type Modal =
  | { kind: "help" | "search" }
  | { kind: "day"; day: string; ids: string[] }
  | { kind: "form"; habit: Habit | null; day: string; name: string };

/** Navigation state can come from an older session, so read only what still fits. */
function plannerSelection(state: unknown, today: string): Selection {
  if (!state || typeof state !== "object") return {};
  const { day, habit, year } = state as Record<string, unknown>;
  return {
    day: typeof day === "string" && day <= today ? day : undefined,
    habit: typeof habit === "string" ? habit : undefined,
    year: typeof year === "number" ? year : undefined,
  };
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

const compact = "(max-width: 700px)";

/** The clock, the phone layout and the stored preferences, kept current while the app is open. */
function useDevice(key: string, notify: (message: string) => void) {
  const [options, setPreferences] = useState(() => preferences(key));
  const [now, setNow] = useState(() => new Date());
  const [phone, setPhone] = useState(() => matchMedia(compact).matches);
  useEffect(() => {
    const media = matchMedia(compact);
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
  function setOptions(patch: Partial<Preferences>) {
    const next = { ...options, ...patch };
    setPreferences(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      notify("Preferences Could Only Be Applied For This Session.");
    }
  }
  return { options, setOptions, now, setNow, phone };
}

function Home({ account }: { account: Account }) {
  const { habits, error, notice, setNotice, saving, retry, update, encryption } =
    useHabits(account);
  const key = account ? `${preferenceKey}.${account.id}` : preferenceKey;
  const { options, setOptions, now, setNow, phone } = useDevice(key, setNotice);
  const [modal, setModal] = useState<Modal | null>(null);
  const draft = modal?.kind === "form" ? modal : null;
  const navigate = useNavigate();
  const location = useLocation();
  const path = location.pathname;
  const current = currentHabit(path, habits);
  const view = currentView(path, current, phone);
  const today = dateKey(localDay(now, options.dayEnd));
  const active = useMemo(() => habits.filter((habit) => !habit.archived), [habits]);
  const sunday = options.weekStart === "Sunday";
  const name = account?.displayName ?? options.name;
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k" && !modal && !phone) {
        event.preventDefault();
        setModal({ kind: "search" });
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [modal, phone]);
  useEffect(() => {
    if (path) window.scrollTo(0, 0);
    setModal(null);
  }, [path]);
  function go(target: string) {
    navigate(target, { state: { origin: path } });
  }
  function back() {
    if (phone && location.state?.origin) navigate(-1);
    else go(current?.archived ? "/archived" : "/");
  }
  function open(habit: Habit) {
    setModal(null);
    go(`/habits/${encodeURIComponent(habit.id)}`);
  }
  function editor(habit: Habit | null, typed = "") {
    const opened = new Date();
    setNow(opened);
    setNotice("");
    const day = dateKey(localDay(opened, options.dayEnd));
    setModal({ kind: "form", habit, day, name: typed });
  }
  function correct(day: string, items: Habit[]) {
    setNotice("");
    setModal({ kind: "day", day, ids: items.map((habit) => habit.id) });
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
    if (saved) setModal(null);
  }
  const change: Change = (habit, next) => {
    if (!currentDay(today)) {
      setNotice("The Day Changed. Review Today And Retry Your Change.");
      return;
    }
    if (next !== habit) void update(habits.map((item) => (item.id === habit.id ? next : item)));
  };
  async function archive(habit: Habit) {
    const next = { ...habit, archived: !habit.archived };
    if (await update(habits.map((item) => (item.id === habit.id ? next : item))))
      go(next.archived ? "/archived" : "/");
  }

  function content() {
    const home: HomeProps = {
      habits: active,
      today,
      options,
      open,
      change,
      correct,
      create: () => editor(null),
    };
    if (current)
      return (
        <Detail
          key={current.id}
          habit={current}
          today={today}
          sunday={sunday}
          phone={phone}
          change={change}
          correct={correct}
          edit={() => editor(current)}
          archive={() => archive(current)}
          back={back}
          fullYear={() => navigate("/calendar", { state: { habit: current.id } })}
        />
      );
    switch (view) {
      case "calendar":
        return (
          <YearPlanner
            habits={active}
            today={today}
            sunday={sunday}
            phone={phone}
            selection={plannerSelection(location.state, today)}
            setSelection={(selection) =>
              navigate("/calendar", { replace: true, state: { ...location.state, ...selection } })
            }
            correct={correct}
          />
        );
      case "settings":
        return (
          <Settings
            account={account}
            encryption={encryption}
            restore={account ? undefined : update}
            habits={habits}
            options={options}
            setOptions={setOptions}
            phone={phone}
            section={location.state?.section}
            archived={() => go("/archived")}
          />
        );
      case "archived":
        return <Archived habits={habits.filter((habit) => habit.archived)} open={open} />;
      case "tracker":
        return <PhoneTracker {...home} />;
      case "search":
        return (
          <Search
            habits={habits}
            today={today}
            open={open}
            create={(typed) => editor(null, typed)}
          />
        );
      default:
        return phone ? (
          <PhoneToday {...home} />
        ) : (
          <TrackerHome
            {...home}
            customize={() => navigate("/settings", { state: { section: "home" } })}
          />
        );
    }
  }

  function dialog() {
    // Only the form shows messages of its own. Anything else would cover them.
    const covered = error || (modal?.kind === "day" && notice);
    if (!modal || (covered && modal.kind !== "form")) return null;
    const close = () => setModal(null);
    switch (modal.kind) {
      case "help":
        return <Help close={close} />;
      case "search":
        return (
          <SearchDialog
            habits={habits}
            today={today}
            open={open}
            create={(typed) => editor(null, typed)}
            close={close}
          />
        );
      case "day":
        return (
          <DayDialog
            day={modal.day}
            habits={habits.filter((habit) => modal.ids.includes(habit.id))}
            today={today}
            open={open}
            change={change}
            close={close}
          />
        );
      default:
        return (
          <HabitForm
            today={modal.day}
            editing={modal.habit}
            name={modal.name}
            create={submit}
            notice={error || notice}
            retry={error && account ? retry : undefined}
            phone={phone}
            sunday={sunday}
            close={close}
          />
        );
    }
  }

  if (Unlock && account && blocksSync(encryption.status))
    return (
      <Suspense fallback={<DefaultLoading />}>
        <Unlock account={account} encryption={encryption} />
      </Suspense>
    );

  const failure = account ? (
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
  );
  const title = draft ? (draft.habit ? "Edit Habit" : "New Habit") : titles[view];
  const nested = ["detail", "settings", "archived"].includes(view);

  return (
    <div
      className="app"
      data-theme={options.theme}
      style={{ "--accent": `light-dark(${colours[options.accent].join()})` } as CSSProperties}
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
        <TopBar
          view={view}
          title={nested ? (current?.name ?? titles[view]) : undefined}
          phone={phone}
          account={account}
          name={name}
          go={go}
          back={back}
          create={() => editor(null)}
          search={() => setModal({ kind: "search" })}
          help={() => setModal({ kind: "help" })}
        />
        <main className={`content ${view}-view`}>
          {notice && !draft && (
            <div role="status" className="error-banner">
              {notice}
              <button type="button" onClick={() => setNotice("")}>
                Dismiss
              </button>
            </div>
          )}
          {error ? (
            <div hidden={Boolean(draft)}>{failure}</div>
          ) : (
            <>
              <Reminders messages={reminders(active, now, today, options)} today={today} />
              {content()}
            </>
          )}
        </main>
        {phone && <TabBar view={view} go={go} />}
        {dialog()}
      </fieldset>
    </div>
  );
}
