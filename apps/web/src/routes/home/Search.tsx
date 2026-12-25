import { matchesName } from "@habits/wasm";
import type { Habit } from "@web/habits/model";
import { Dialog } from "@web/routes/home/Dialog";
import { status } from "@web/routes/home/display";
import { useLayoutEffect, useRef, useState } from "react";

export type SearchProps = {
  habits: Habit[];
  today: string;
  open: (habit: Habit) => void;
  create: (name: string) => void;
};

export function Search({ habits, today, open, create }: SearchProps) {
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => field.current?.focus(), []);
  const term = query.trim();
  const found = habits.filter((habit) => matchesName(habit.name, habit.archived, term));
  const name = term.charAt(0).toUpperCase() + term.slice(1);
  return (
    <form
      className="search"
      onSubmit={(event) => {
        event.preventDefault();
        if (found.length) open(found[0]);
        else create(name);
      }}
    >
      <label>
        Search Habits
        <input
          ref={field}
          type="search"
          enterKeyHint="search"
          maxLength={120}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <section aria-label="Habits">
        <h3>Habits</h3>
        {found.map((habit) => (
          <button type="button" key={habit.id} onClick={() => open(habit)}>
            <strong>{habit.name}</strong>
            <span className="mono">{status(habit, today)}</span>
          </button>
        ))}
        {!found.length && <p>{term ? "No Matching Habits" : "No Habits Yet"}</p>}
      </section>
      <section aria-label="Actions">
        <h3>Actions</h3>
        <button type="button" onClick={() => create(name)}>
          <strong>{name ? `New Habit Named "${name}"` : "New Habit"}</strong>
        </button>
      </section>
    </form>
  );
}

export function SearchDialog({ close, ...props }: SearchProps & { close: () => void }) {
  return (
    <Dialog title="Search" className="search-dialog" close={close}>
      <Search {...props} />
    </Dialog>
  );
}
