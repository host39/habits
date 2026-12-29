import type { Habit } from "@web/habits/model";
import { parseProfile } from "@web/habits/storage";
import { Dialog } from "@web/routes/home/Dialog";
import { quantity } from "@web/routes/home/display";
import { useRef, useState } from "react";

type Props = {
  restore: (habits: Habit[]) => Promise<boolean>;
};

export function RestoreProfile({ restore }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [restored, setRestored] = useState(false);
  const [pending, setPending] = useState<{ habits: Habit[]; save: Props["restore"] }>();

  async function read(file: File) {
    setRestored(false);
    setError("");
    // Allow whitespace in pretty-printed exports while bounding the in-memory file read.
    if (file.size > 32 * 1024 * 1024) {
      setError("Choose a Habits JSON file no larger than 32 MB.");
      return;
    }
    setReading(true);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      // Retain the save callback with its original revision through confirmation.
      setPending({ habits: parseProfile(text), save: restore });
    } catch {
      setError("Could not read a valid Habits JSON profile. Nothing changed.");
    } finally {
      setReading(false);
    }
  }

  async function confirm() {
    if (!pending) return;
    setPending(undefined);
    if (await pending.save(pending.habits)) setRestored(true);
    else setError("Restore could not be confirmed. Check your local habits before retrying.");
  }

  return (
    <>
      <div className="setting">
        <span>Restore Local Profile</span>
        <input
          ref={input}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label="Profile JSON"
          onChange={({ currentTarget }) => {
            const file = currentTarget.files?.[0];
            currentTarget.value = "";
            if (file) void read(file);
          }}
        />
        <button type="button" disabled={reading} onClick={() => input.current?.click()}>
          {reading ? "Reading…" : "Import JSON"}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {restored && <p role="status">Local profile restored.</p>}
      {pending && (
        <Dialog title="Restore Local Profile" close={() => setPending(undefined)}>
          <div className="dialog-body">
            <p>This file contains {quantity(pending.habits.length, "habit")}.</p>
            <p>
              This will replace all local habits, including archived habits, schedules and
              completions. Your settings will stay the same.
            </p>
            <div className="correct-row">
              <button type="button" onClick={() => setPending(undefined)}>
                Cancel
              </button>
              <button type="button" className="warning" onClick={confirm}>
                Restore Profile
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
