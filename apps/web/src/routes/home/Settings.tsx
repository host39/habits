import type { Account } from "@web/auth/AccountGate";
import type { Habit } from "@web/habits/model";
import {
  type Alert,
  colours,
  exportFile,
  type HomeSection,
  homeSections,
  moveSection,
  type Preferences,
} from "@web/habits/preferences";
import { format, hourName, linkedApps, linkedServer, quantity } from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { RestoreProfile } from "@web/routes/home/RestoreProfile";
import type { Encryption } from "@web/routes/home/useHabits";
import {
  lazy,
  type PointerEvent,
  type ReactNode,
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import "@web/assets/styles/settings.css";

/** Only accounts on a server need encryption, so local builds leave it out. */
const EncryptionSettings = import.meta.env.HABITS_SERVER
  ? lazy(() => import("@web/routes/home/Encryption"))
  : null;

const AccountEmail = import.meta.env.HABITS_SERVER ? lazy(() => import("@web/auth/Email")) : null;
const AccountPassword = import.meta.env.HABITS_SERVER
  ? lazy(() => import("@web/auth/AccountPassword"))
  : null;
const AccountSecurity = import.meta.env.HABITS_SERVER
  ? lazy(() => import("@web/auth/AccountPasskeys"))
  : null;

const AccountSessions = import.meta.env.HABITS_SERVER
  ? lazy(() => import("@web/auth/AccountSessions"))
  : null;

const Connections = import.meta.env.HABITS_SERVER
  ? lazy(() => import("@web/routes/home/Connections"))
  : null;

const sections = {
  general: "General",
  appearance: "Appearance",
  home: "Home",
  reminders: "Reminders",
  ...(EncryptionSettings && { encryption: "Encryption" }),
  links: "Linked Apps",
  data: "Data And Export",
  account: "Account",
};
const accents = Object.keys(colours) as (keyof typeof colours)[];
// January 7, 2024 is a Sunday.
const days = Array.from({ length: 7 }, (_, index) =>
  format(`2024-01-${String(7 + index).padStart(2, "0")}`, { weekday: "long" })
);

type SettingsProps = {
  account: Account;
  encryption: Encryption;
  options: Preferences;
  setOptions: (patch: Partial<Preferences>) => void;
  habits: Habit[];
  phone: boolean;
  /** The section to open on. */
  section?: string;
  archived: () => void;
  restore?: (habits: Habit[]) => Promise<boolean>;
};
type OptionProps = Pick<SettingsProps, "options" | "setOptions" | "phone">;

function csvCell(text: string) {
  // Quoting protects delimiters, but spreadsheets can still evaluate a quoted formula.
  const safe = /^\s*[=+@\-＝＋＠－]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}

function exportCompletions(habits: Habit[]) {
  const rows = ["Habit,Group,Date,Recorded At"];
  for (const habit of habits) {
    for (const event of habit.completions) {
      rows.push([habit.name, habit.group, event.day, event.recordedAt].map(csvCell).join(","));
    }
  }
  exportFile("completions.csv", rows.join("\r\n"), "text/csv;charset=utf-8");
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={-1} aria-label={title}>
      <div className="section-head">
        <h2>{title}</h2>
      </div>
      {children}
    </section>
  );
}
function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="setting">
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <div>{children}</div>
    </div>
  );
}
function Choice<Value extends string | number>({
  label,
  values,
  value,
  name = String,
  phone,
  change,
}: {
  label: string;
  values: readonly Value[];
  value: Value;
  name?: (value: Value) => string;
  phone: boolean;
  change: (value: Value) => void;
}) {
  if (phone)
    return (
      <select
        aria-label={label}
        value={value}
        onChange={(event) => change(values[event.target.selectedIndex])}
      >
        {values.map((item) => (
          <option key={item} value={item}>
            {name(item)}
          </option>
        ))}
      </select>
    );
  return (
    <fieldset className="segments" aria-label={label}>
      {values.map((item) => (
        <button type="button" key={item} aria-pressed={item === value} onClick={() => change(item)}>
          {name(item)}
        </button>
      ))}
    </fieldset>
  );
}
function Switch({
  label,
  on,
  change,
}: {
  label: string;
  on: boolean;
  change: (on: boolean) => void;
}) {
  return (
    <input
      type="checkbox"
      role="switch"
      className="switch"
      aria-label={label}
      aria-checked={on}
      checked={on}
      onChange={(event) => change(event.target.checked)}
    />
  );
}

function General({ account, options, setOptions, phone }: OptionProps & { account: Account }) {
  return (
    <Section id="general" title="General">
      <Row label="Display Name">
        {account ? (
          <span>{account.displayName}</span>
        ) : (
          <input
            type="text"
            className="name-field"
            aria-label="Display Name"
            placeholder="Local Profile"
            value={options.name}
            maxLength={60}
            onChange={(event) => setOptions({ name: event.target.value })}
          />
        )}
      </Row>
      <Row label="Week Starts On" note="Weekly Goals Always Start On Monday">
        <Choice
          label="Week Starts On"
          phone={phone}
          values={["Monday", "Sunday"]}
          value={options.weekStart}
          change={(weekStart) => setOptions({ weekStart })}
        />
      </Row>
      <Row label="Day Ends At">
        <select
          aria-label="Day Ends At"
          value={options.dayEnd}
          onChange={(event) => setOptions({ dayEnd: Number(event.target.value) })}
        >
          {[0, 1, 2, 3, 4, 5].map((hour) => (
            <option key={hour} value={hour}>
              {hourName(hour)}
            </option>
          ))}
        </select>
      </Row>
    </Section>
  );
}

function Appearance({ options, setOptions, phone }: OptionProps) {
  return (
    <Section id="appearance" title="Appearance">
      <Row label="Theme">
        <Choice
          label="Theme"
          phone={phone}
          values={["Match System", "Light", "Dark"]}
          value={options.theme}
          change={(theme) => setOptions({ theme })}
        />
      </Row>
      <Row label="Accent Colour" note={phone ? undefined : options.accent}>
        <fieldset className="swatches" aria-label="Accent Colour">
          {accents.map((accent) => (
            <button
              key={accent}
              type="button"
              title={accent}
              aria-label={accent}
              aria-pressed={options.accent === accent}
              style={{ backgroundColor: `light-dark(${colours[accent].join()})` }}
              onClick={() => setOptions({ accent })}
            />
          ))}
        </fieldset>
        {!phone && (
          <span className="primary preview-button" aria-hidden="true">
            Preview Button
          </span>
        )}
      </Row>
      {!phone && (
        <Row label="Tracker Range">
          <Choice
            label="Tracker Range"
            phone={false}
            values={[2, 4, 8]}
            value={options.range}
            name={(weeks) => `${weeks} Weeks`}
            change={(range) => setOptions({ range })}
          />
        </Row>
      )}
    </Section>
  );
}

function HomeSections({ options, setOptions }: OptionProps) {
  const { sections } = options;
  const list = useRef<HTMLDivElement>(null);
  const dragged = useRef<{ id: HomeSection; pointerId: number } | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const source = () => sections.findIndex(({ id }) => id === dragged.current?.id);
  const from = target === null ? -1 : source();
  const items = from < 0 || target === null ? sections : moveSection(sections, from, target);

  function move(from: number, to: number) {
    const next = moveSection(sections, from, to);
    if (next !== sections) setOptions({ sections: next });
  }
  function position(event: PointerEvent) {
    const row = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-position]");
    return row && list.current?.contains(row) ? Number(row.dataset.position) : null;
  }
  function cancel() {
    dragged.current = null;
    setTarget(null);
  }
  return (
    <Section id="home" title="Home Sections">
      <div
        ref={list}
        onPointerMove={(event) => {
          if (dragged.current?.pointerId === event.pointerId) setTarget(position(event));
        }}
        onPointerUp={(event) => {
          if (dragged.current?.pointerId !== event.pointerId) return;
          const to = position(event);
          const from = source();
          cancel();
          if (from >= 0 && to !== null) move(from, to);
        }}
        onLostPointerCapture={(event) => {
          if (dragged.current?.pointerId === event.pointerId) cancel();
        }}
      >
        {items.map(({ id, shown }, index) => {
          const title = homeSections[id];
          return (
            <div className="setting home-section" key={id} data-position={index}>
              <button
                type="button"
                className="grip"
                tabIndex={-1}
                aria-label={`Drag ${title}`}
                onPointerDown={(event) => {
                  if (event.button !== 0 || dragged.current) return;
                  dragged.current = { id, pointerId: event.pointerId };
                  // Keep capture on the list while the rows move underneath it.
                  list.current?.setPointerCapture(event.pointerId);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && dragged.current) {
                    list.current?.releasePointerCapture(dragged.current.pointerId);
                    cancel();
                  }
                }}
              >
                <Icon name="grip" />
              </button>
              <span>{title}</span>
              <div>
                <button
                  type="button"
                  className="square-button"
                  aria-label={`Move ${title} Up`}
                  disabled={!index}
                  onClick={() => move(index, index - 1)}
                >
                  <Icon name="up" />
                </button>
                <button
                  type="button"
                  className="square-button"
                  aria-label={`Move ${title} Down`}
                  disabled={index === items.length - 1}
                  onClick={() => move(index, index + 1)}
                >
                  <Icon name="down" />
                </button>
                <Switch
                  label={`Show ${title}`}
                  on={shown}
                  change={(on) =>
                    setOptions({
                      sections: sections.map((item) => (item.id === id ? { id, shown: on } : item)),
                    })
                  }
                />
              </div>
            </div>
          );
        })}
      </div>
    </Section>
  );
}

function AlertFields<Value extends Alert>({
  label,
  alert,
  change,
  children,
}: {
  label: string;
  alert: Value;
  change: (alert: Value) => void;
  children?: ReactNode;
}) {
  return (
    <Row label={label}>
      {children}
      <input
        type="time"
        required
        aria-label={`${label} Time`}
        value={alert.time}
        onChange={(event) => {
          if (event.target.value) change({ ...alert, time: event.target.value });
        }}
      />
      <Switch label={label} on={alert.on} change={(on) => change({ ...alert, on })} />
    </Row>
  );
}
function Reminders({ options, setOptions }: OptionProps) {
  const { morning, atRisk, review } = options;
  return (
    <Section id="reminders" title="Reminders">
      <AlertFields
        label="Morning Summary"
        alert={morning}
        change={(next) => setOptions({ morning: next })}
      />
      <AlertFields
        label="Streak At Risk"
        alert={atRisk}
        change={(next) => setOptions({ atRisk: next })}
      />
      <AlertFields
        label="Weekly Review"
        alert={review}
        change={(next) => setOptions({ review: next })}
      >
        <select
          aria-label="Weekly Review Day"
          value={review.day}
          onChange={(event) =>
            setOptions({ review: { ...review, day: event.target.selectedIndex } })
          }
        >
          {days.map((day, index) => (
            <option key={day} value={index}>
              {day}
            </option>
          ))}
        </select>
      </AlertFields>
      <p className="notes">Reminders appear while Habits is open.</p>
    </Section>
  );
}

export function Settings(props: SettingsProps) {
  const { account, encryption, habits, archived, phone, section } = props;
  const [current, setCurrent] = useState(section ?? "general");
  useEffect(() => {
    if (section) document.getElementById(section)?.focus();
  }, [section]);
  return (
    <>
      <header className="page-head compact">
        <h1>Settings</h1>
      </header>
      <div className="settings">
        {!phone && (
          <nav aria-label="Settings">
            {Object.entries(sections).map(([id, title]) => (
              <button
                type="button"
                key={id}
                aria-current={current === id ? "location" : undefined}
                onClick={() => {
                  setCurrent(id);
                  document.getElementById(id)?.focus();
                }}
              >
                {title}
              </button>
            ))}
          </nav>
        )}
        <div>
          <General {...props} />
          <Appearance {...props} />
          {!phone && <HomeSections {...props} />}
          <Reminders {...props} />
          {EncryptionSettings && account && (
            <Section id="encryption" title="Encryption">
              <Suspense>
                <EncryptionSettings account={account} encryption={encryption} />
              </Suspense>
            </Section>
          )}
          <Section id="links" title="Linked Apps">
            {Connections && account && (
              <Suspense>
                <Connections
                  key={account.id}
                  account={account}
                  available={encryption.access === "server"}
                />
              </Suspense>
            )}
            {linkedApps.map(([app, name, unlinked]) => {
              const linked = account
                ? 0
                : habits.filter((habit) => linkedServer(habit, app)).length;
              return (
                <Row
                  key={app}
                  label={name}
                  note={!phone && linked ? `${quantity(linked, "Habit")} Linked` : undefined}
                >
                  <span className={linked ? "connected" : "muted"}>
                    {account ? "Unavailable" : linked ? "Connected" : unlinked}
                  </span>
                </Row>
              );
            })}
            {account && <p className="notes">Taskies and Milestones connections need an update.</p>}
          </Section>
          <Section id="data" title="Data And Export">
            <Row label="Completion Events">
              <button type="button" onClick={() => exportCompletions(habits)}>
                Download CSV
              </button>
            </Row>
            <Row label="Profile">
              <button
                type="button"
                onClick={() =>
                  exportFile("habits.json", JSON.stringify(habits, null, 2), "application/json")
                }
              >
                Download JSON
              </button>
            </Row>
            {!account && props.restore && <RestoreProfile restore={props.restore} />}
            <Row label="Archived Habits">
              <button type="button" onClick={archived}>
                Open Archived
              </button>
            </Row>
          </Section>
          <Section id="account" title="Account">
            {AccountPassword && account && (
              <Suspense>
                <AccountPassword account={account} encryption={encryption} />
              </Suspense>
            )}
            {AccountEmail && account && (
              <Suspense>
                <AccountEmail account={account} />
              </Suspense>
            )}
            {AccountSecurity && account && (
              <Suspense>
                <AccountSecurity key={account.id} account={account} />
              </Suspense>
            )}
            {AccountSessions && account && (
              <Suspense>
                <AccountSessions key={account.id} account={account} />
              </Suspense>
            )}
            {account ? (
              <Row label={`Signed In As ${account.displayName}`} note={account.username}>
                <button type="button" className="warning" onClick={account.signOut}>
                  Sign Out
                </button>
              </Row>
            ) : (
              <Row label="Local Profile">
                <span className="muted">Stored On This Device</span>
              </Row>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
