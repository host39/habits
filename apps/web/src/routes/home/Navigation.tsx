import logo from "@web/assets/images/habits-icon.svg";
import type { Account } from "@web/auth/AccountGate";
import type { Habit } from "@web/habits/model";
import { initials } from "@web/habits/preferences";
import { groups } from "@web/routes/home/display";
import { Icon } from "@web/routes/home/Icon";
import { useEffect, useRef, useState } from "react";

const tabs = [
  ["home", "Today", "/"],
  ["all", "All Habits", "/all"],
  ["calendar", "Calendar", "/calendar"],
  ["settings", "Settings", "/settings"],
] as const;
export function Navigation({
  view,
  active,
  name,
  account,
  query,
  group,
  go,
  search,
  help,
  phone,
}: {
  view: string;
  active: Habit[];
  name: string;
  account: Account;
  group: string;
  query: string;
  go: (target: string, group?: string) => void;
  search: (query: string) => void;
  help: () => void;
  phone: boolean;
}) {
  const displayName = account?.displayName ?? name;
  const [menu, setMenu] = useState(false);
  const profile = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    function close(event: PointerEvent) {
      if (event.target instanceof Node && !profile.current?.contains(event.target)) setMenu(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setMenu(false);
        trigger.current?.focus();
      }
    }
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [menu]);
  function visit(path: string, filter?: string) {
    setMenu(false);
    go(path, filter);
  }
  if (phone)
    return (
      <nav className="bottom-nav" aria-label="Mobile Navigation">
        {tabs.map(([icon, label, path]) => (
          <button
            type="button"
            className="plain"
            key={icon}
            aria-current={
              view === icon || (icon === "all" && (view === "detail" || view === "archived"))
                ? "page"
                : undefined
            }
            onClick={() => visit(path)}
          >
            <Icon name={icon} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    );
  return (
    <aside className="sidebar">
      <button type="button" className="brand plain" onClick={() => visit("/")}>
        <img src={logo} alt="" />
        Habits
      </button>
      <label className="search-box">
        <Icon name="search" />
        <input
          id="side-search"
          aria-label="Search Habits"
          placeholder="Search"
          type="search"
          value={query}
          onChange={(event) => search(event.target.value)}
        />
        <kbd>Ctrl K</kbd>
      </label>
      <nav className="side-nav" aria-label="Main Navigation">
        <button
          type="button"
          className="plain"
          aria-current={view === "home" ? "page" : undefined}
          onClick={() => visit("/")}
        >
          <Icon name="home" />
          Home
        </button>
        <button
          type="button"
          className="plain"
          aria-current={view === "calendar" ? "page" : undefined}
          onClick={() => visit("/calendar")}
        >
          <Icon name="calendar" />
          Calendar
        </button>
        <p>Groups</p>
        {groups.map((item) => (
          <button
            type="button"
            key={item}
            className="plain"
            aria-current={group === item && view === "all" ? "page" : undefined}
            onClick={() => visit("/all", item)}
          >
            <i className={`dot ${item.toLowerCase()}`} />
            {item}
            <span>{active.filter((habit) => habit.group === item).length}</span>
          </button>
        ))}
      </nav>
      <div ref={profile} className="profile">
        <span className="avatar" aria-hidden="true">
          {initials(displayName)}
        </span>
        <span title={displayName}>{displayName || "Local Profile"}</span>
        <button
          className="plain"
          type="button"
          aria-label="Help"
          onClick={() => {
            setMenu(false);
            help();
          }}
        >
          <Icon name="help" />
        </button>
        <button
          type="button"
          ref={trigger}
          className="plain"
          aria-label="Account Menu"
          aria-expanded={menu}
          onClick={() => setMenu(!menu)}
        >
          •••
        </button>
        {menu && (
          <div className="side-menu card">
            <button className="plain" type="button" onClick={() => visit("/settings")}>
              Settings
            </button>
            <button
              className="plain"
              type="button"
              onClick={() => {
                setMenu(false);
                help();
              }}
            >
              Help
            </button>
            <button className="plain" type="button" onClick={() => visit("/archived")}>
              Archived
            </button>
            {account && (
              <button className="plain" type="button" onClick={account.signOut}>
                Sign Out
              </button>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
