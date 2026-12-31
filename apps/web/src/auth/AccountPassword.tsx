import type { Account } from "@web/auth/AccountGate";
import { AccountError, hasSecurityKey, securityKeyStepUp } from "@web/auth/client";
import { AccountProblem, useAccountAction } from "@web/auth/controls";
import { Dialog } from "@web/routes/home/Dialog";
import type { Encryption } from "@web/routes/home/useHabits";
import { type FormEvent, useState } from "react";

export default function AccountPassword({
  account,
  encryption,
}: {
  account: NonNullable<Account>;
  encryption: Encryption;
}) {
  const action = useAccountAction();
  const [open, setOpen] = useState(false);
  const [secondFactor, setSecondFactor] = useState(false);
  const [canUseKey, setCanUseKey] = useState(false);
  const [problem, setProblem] = useState("");
  const [changed, setChanged] = useState(false);

  function close() {
    setOpen(false);
    setProblem("");
  }

  function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const current = String(fields.get("current"));
    const next = String(fields.get("next"));
    if (next !== fields.get("repeat")) {
      setProblem("The new passwords don’t match.");
      return;
    }
    setProblem("");
    const factor = String(fields.get("code") ?? "") || undefined;
    void action.run(async (signal) => {
      await account.changePassword(current, next, factor, signal).catch(async (error: unknown) => {
        if (error instanceof AccountError && error.code === "STEP_UP_REQUIRED") {
          setSecondFactor(true);
          setCanUseKey(await hasSecurityKey(account.request, signal).catch(() => false));
        }
        throw error;
      });
      const hadPasswordSlot = encryption.slots.some((slot) => slot.kind === "password");
      const pending = hadPasswordSlot
        ? await encryption.run((store, vault) => store.secure(vault.rewrapPassword))
        : "";
      setOpen(false);
      setChanged(true);
      if (pending)
        setProblem(
          "The password changed. Sign in again and use your recovery key to restore password unlock."
        );
    });
  }

  return (
    <>
      <div className="setting">
        <span>Sign-In Password</span>
        {!open && (
          <button
            type="button"
            onClick={() => {
              setOpen(true);
              setSecondFactor(false);
              setChanged(false);
              setProblem("");
              action.clear();
            }}
          >
            Change Password
          </button>
        )}
      </div>
      {open && (
        <Dialog title="Change Password" close={close} dismissable={!action.pending}>
          <form className="dialog-body address-form account-stack" method="post" onSubmit={change}>
            <p>Changing your password signs out other sessions and ends access tokens.</p>
            <label>
              Current Password
              <input
                name="current"
                type="password"
                autoComplete="current-password"
                readOnly={action.busy}
                required
              />
            </label>
            <label>
              New Password
              <input
                name="next"
                type="password"
                autoComplete="new-password"
                readOnly={action.busy}
                required
              />
            </label>
            <label>
              Confirm New Password
              <input
                name="repeat"
                type="password"
                autoComplete="new-password"
                readOnly={action.busy}
                required
              />
            </label>
            {secondFactor && (
              <>
                <label>
                  Authenticator or Recovery Code
                  <input name="code" autoComplete="one-time-code" readOnly={action.busy} required />
                </label>
                {canUseKey && (
                  <button
                    type="button"
                    disabled={action.busy}
                    onClick={() =>
                      void action.run(async (signal) => {
                        await securityKeyStepUp(account.request, signal);
                        if (!signal.aborted) setSecondFactor(false);
                      })
                    }
                  >
                    Verify With a Security Key
                  </button>
                )}
              </>
            )}
            <AccountProblem message={problem || action.error} />
            <div className="actions">
              <button type="button" disabled={action.pending} onClick={close}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={action.busy}>
                Save New Password
              </button>
            </div>
          </form>
        </Dialog>
      )}
      {changed && <p role="status">Your password changed.</p>}
      {!open && <AccountProblem message={problem} />}
    </>
  );
}
