import logo from "@web/assets/images/habits-icon.svg";
import type { Account } from "@web/auth/AccountGate";
import { initials } from "@web/habits/preferences";
import { Icon } from "@web/routes/home/Icon";
import { useEffect, useRef, useState } from "react";

const phoneTabs = [
  ["today", "Today", "/"],
  ["tracker", "Tracker", "/tracker"],
  ["calendar", "Calendar", "/calendar"],
  ["search", "Search", "/search"],
] as const;

function AccountMenu({
  account,
  name,
  go,
  help,
}: {
  account: Account;
  name: string;
  go: (path: string) => void;
  help: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function press(event: PointerEvent) {
      if (event.target instanceof Node && !menu.current?.contains(event.target)) setOpen(false);
    }
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener("pointerdown", press);
    document.addEventListener("keydown", dismiss);
    return () => {
      document.removeEventListener("pointerdown", press);
      document.removeEventListener("keydown", dismiss);
    };
  }, [open]);
  function choose(action: () => void) {
    setOpen(false);
    action();
  }
  return (
    <div ref={menu} className="account">
      <span className="avatar" aria-hidden="true">
        {initials(name)}
      </span>
      <span className="account-name" title={name}>
        {name || "Local Profile"}
      </span>
      <button
        type="button"
        ref={trigger}
        aria-label="Account Menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className="menu">
          <button type="button" onClick={() => choose(() => go("/settings"))}>
            Settings
          </button>
          <button type="button" onClick={() => choose(help)}>
            Help
          </button>
          <button type="button" onClick={() => choose(() => go("/archived"))}>
            Archived
          </button>
          {account && (
            <button type="button" className="warning" onClick={account.signOut}>
              Sign Out
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function TopBar({
  view,
  title,
  phone,
  account,
  name,
  go,
  back,
  create,
  search,
  help,
}: {
  view: string;
  /** Replaces the logo with a back arrow on the phone. */
  title?: string;
  phone: boolean;
  account: Account;
  name: string;
  go: (path: string) => void;
  back: () => void;
  create: () => void;
  search: () => void;
  help: () => void;
}) {
  return (
    <header className="top-bar">
      {phone && title ? (
        <div className="top-title">
          <button type="button" aria-label="Back" onClick={back}>
            <Icon name="back" />
          </button>
          <span>{title}</span>
        </div>
      ) : (
        <button type="button" className="brand" onClick={() => go("/")}>
          <img src={logo} alt="" />
          Habits
        </button>
      )}
      {!phone && (
        <>
          <nav aria-label="Main Navigation">
            <button
              type="button"
              aria-current={view === "home" || view === "detail" ? "page" : undefined}
              onClick={() => go("/")}
            >
              Tracker
            </button>
            <button
              type="button"
              aria-current={view === "calendar" ? "page" : undefined}
              onClick={() => go("/calendar")}
            >
              Calendar
            </button>
          </nav>
          <button
            type="button"
            className="search-box"
            aria-keyshortcuts="Control+K"
            onClick={search}
          >
            <Icon name="search" />
            Search
          </button>
        </>
      )}
      <button type="button" className="new-habit" aria-label="New Habit" onClick={create}>
        <Icon name="plus" />
        {!phone && "New Habit"}
      </button>
      <AccountMenu account={account} name={name} go={go} help={help} />
    </header>
  );
}

export function TabBar({ view, go }: { view: string; go: (path: string) => void }) {
  const active = view === "home" ? "today" : view === "detail" ? "tracker" : view;
  return (
    <nav className="tab-bar" aria-label="Mobile Navigation">
      {phoneTabs.map(([icon, label, path]) => (
        <button
          type="button"
          key={icon}
          aria-current={active === icon ? "page" : undefined}
          onClick={() => go(path)}
        >
          <Icon name={icon} />
          {label}
        </button>
      ))}
    </nav>
  );
}
