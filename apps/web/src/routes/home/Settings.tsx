import type { Account } from "@web/auth/AccountGate";
import type { Habit } from "@web/habits/model";
import { colours, exportFile, initials, type Preferences } from "@web/habits/preferences";
import { linkedApps, linkedServer, quantity } from "@web/routes/home/display";
import { useState } from "react";
import "@web/assets/styles/settings.css";

const sections = {
  general: "General",
  appearance: "Appearance",
  notifications: "Notifications",
  links: "Linked Apps",
  data: "Data And Export",
  account: "Account",
};
const themes = ["Light", "Dark", "Match System"] as const;
const densities = ["Comfortable", "Compact"] as const;
const accents = Object.keys(colours) as (keyof typeof colours)[];
const alerts = [
  ["morning", "Morning Summary", "What Is Due Today, At 7:00 AM"],
  ["atRisk", "Streak At Risk", "At 8:00 PM If A Due Habit Is Open"],
  ["review", "Weekly Review", "Sunday At 6:00 PM"],
] as const;

type SettingsProps = {
  account: Account;
  options: Preferences;
  setOptions: (patch: Partial<Preferences>) => void;
  habits: Habit[];
  archived: () => void;
  help: () => void;
};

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

function Appearance({ options, setOptions }: Pick<SettingsProps, "options" | "setOptions">) {
  return (
    <section
      className="card preferences-appearance"
      id="appearance"
      tabIndex={-1}
      aria-label="Appearance"
    >
      <h2 className="wide">Appearance</h2>
      <div className="preference">
        <label htmlFor="theme">Theme</label>
        <select
          className="phone"
          id="theme"
          value={options.theme}
          onChange={(event) => setOptions({ theme: themes[event.target.selectedIndex] })}
        >
          {themes.map((theme) => (
            <option key={theme}>{theme}</option>
          ))}
        </select>
        <div className="choices wide">
          {themes.map((theme) => (
            <button
              key={theme}
              type="button"
              aria-pressed={options.theme === theme}
              onClick={() => setOptions({ theme })}
            >
              {theme}
            </button>
          ))}
        </div>
      </div>
      <div className="preference">
        <div className="between">
          <label htmlFor="accent">Accent Colour</label>
          <span className="wide">{options.accent}</span>
        </div>
        <div className="accent-choice phone">
          <i aria-hidden="true" />
          <select
            id="accent"
            value={options.accent}
            onChange={(event) => setOptions({ accent: accents[event.target.selectedIndex] })}
          >
            {accents.map((accent) => (
              <option key={accent}>{accent}</option>
            ))}
          </select>
        </div>
        <div className="swatches wide">
          {accents.map((accent) => (
            <button
              key={accent}
              type="button"
              title={accent}
              aria-label={accent}
              aria-pressed={options.accent === accent}
              style={{ backgroundColor: colours[accent] }}
              onClick={() => setOptions({ accent })}
            />
          ))}
        </div>
        <div className="accent-preview wide">
          Preview{" "}
          <span aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
          </span>
          <span>Done Days, Progress And Buttons. Today Stays Ember.</span>
        </div>
      </div>
      <div className="preference">
        <label htmlFor="density">Density</label>
        <select
          className="phone"
          id="density"
          value={options.density}
          onChange={(event) => setOptions({ density: densities[event.target.selectedIndex] })}
        >
          {densities.map((density) => (
            <option key={density}>{density}</option>
          ))}
        </select>
        <div className="choices wide">
          {densities.map((density) => (
            <button
              key={density}
              type="button"
              aria-pressed={options.density === density}
              onClick={() => setOptions({ density })}
            >
              {density}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

export function Settings({ account, options, setOptions, habits, archived, help }: SettingsProps) {
  const [current, setCurrent] = useState("general");
  return (
    <>
      <header className="page-head">
        <div>
          <p className="wide">Habits</p>
          <h1>Settings</h1>
        </div>
      </header>
      <div className="preferences">
        <nav className="wide" aria-label="Settings">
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
        <div className="settings-grid">
          <h2 className="group-label phone">General</h2>
          <section
            className="card preferences-general"
            tabIndex={-1}
            id="general"
            aria-label="General"
          >
            <h2 className="wide">General</h2>
            <label className="pair">
              <span>
                Week Starts On
                <small className="wide">Calendar Only · Weekly Goals Start Monday</small>
              </span>
              <select
                aria-label="Week Starts On"
                value={options.weekStart}
                onChange={(event) =>
                  setOptions({ weekStart: event.target.value === "Sunday" ? "Sunday" : "Monday" })
                }
              >
                <option>Monday</option>
                <option>Sunday</option>
              </select>
            </label>
            <label className="pair">
              Day Ends At
              <select
                value={options.dayEnd}
                onChange={(event) => setOptions({ dayEnd: Number(event.target.value) })}
              >
                {[0, 1, 2, 3, 4, 5].map((hour) => (
                  <option key={hour} value={hour}>
                    {hour || 12}:00 AM
                  </option>
                ))}
              </select>
            </label>
            <div className="pair wide">
              Time Zone<strong>{Intl.DateTimeFormat().resolvedOptions().timeZone}</strong>
            </div>
          </section>
          <Appearance options={options} setOptions={setOptions} />
          <h2 className="group-label phone">Notifications</h2>
          <section className="card" tabIndex={-1} id="notifications" aria-label="Notifications">
            <h2 className="wide">Notifications</h2>
            <p className="alert-note">While Habits Is Open</p>
            {alerts.map(([key, title, hint]) => (
              <label key={key} className="pair notification">
                <span>
                  {title}
                  <small>{hint}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  aria-checked={options[key]}
                  aria-label={title}
                  checked={options[key]}
                  onChange={(event) => setOptions({ [key]: event.target.checked })}
                />
              </label>
            ))}
          </section>
          <h2 className="group-label phone">Linked Apps And Data</h2>
          <section
            className="card preferences-links"
            tabIndex={-1}
            id="links"
            aria-label="Linked Apps"
          >
            <h2 className="wide">Linked Apps</h2>
            {linkedApps.map(([app, name]) => {
              const linked = habits.filter((habit) => linkedServer(habit, app)).length;
              return (
                <div key={app} className="pair">
                  {name}
                  <span>{linked ? `${quantity(linked, "Habit")} Linked` : "Not Connected"}</span>
                </div>
              );
            })}
          </section>
          <section
            className="card preferences-data"
            tabIndex={-1}
            id="data"
            aria-label="Data And Export"
          >
            <h2 className="wide">Data And Export</h2>
            <div className="pair">
              Export Completions
              <button type="button" onClick={() => exportCompletions(habits)}>
                <span className="wide">Download </span>CSV
              </button>
            </div>
            <div className="pair">
              Export Habits
              <button
                type="button"
                onClick={() =>
                  exportFile("habits.json", JSON.stringify(habits, null, 2), "application/json")
                }
              >
                <span className="wide">Download </span>JSON
              </button>
            </div>
            <div className="pair">
              Archived Habits
              <button type="button" className="text-link" onClick={archived}>
                View
              </button>
            </div>
          </section>
          <section
            className="card preferences-account"
            tabIndex={-1}
            id="account"
            aria-label="Account"
          >
            <h2 className="wide">Account</h2>
            {account ? (
              <div className="profile-name">
                <span className="avatar" aria-hidden="true">
                  {initials(account.displayName)}
                </span>
                <span className="signed-in">
                  <strong>{account.displayName}</strong>
                  <small>Signed In As {account.username}</small>
                </span>
              </div>
            ) : (
              <label className="profile-name">
                <span className="avatar" aria-hidden="true">
                  {initials(options.name)}
                </span>
                <span>
                  <input
                    type="text"
                    placeholder="Local Profile"
                    aria-label="Display Name"
                    value={options.name}
                    maxLength={60}
                    onChange={(event) => setOptions({ name: event.target.value })}
                  />
                  <small>Stored On This Device Only</small>
                </span>
              </label>
            )}
            <div className="actions">
              {account && (
                <button type="button" onClick={account.signOut}>
                  Sign Out
                </button>
              )}
              <button className="wide" type="button" onClick={help}>
                Help
              </button>
            </div>
          </section>
          <button className="phone" type="button" onClick={help}>
            Help
          </button>
        </div>
      </div>
    </>
  );
}
