import type { MfaChallengeResponse, SignInResponse } from "@rsauth/contracts";
import { AccountError, signInSecondFactor, signOut, type Verify } from "@web/auth/client";
import {
  AccountField,
  AccountProblem,
  useAccountAction,
  useAccountSetup,
} from "@web/auth/controls";
import { RecoveryHelp } from "@web/auth/Recovery";
import { Dialog } from "@web/routes/home/Dialog";
import { type SubmitEvent, useState } from "react";

type Challenge = {
  challenge: MfaChallengeResponse;
  finish: (session: SignInResponse) => void;
  cancel: () => void;
};

// The same second step applies to sign-in and to password confirmation in Settings.
export function useSecondFactor() {
  const [step, setStep] = useState<Challenge>();
  const verify: Verify = (challenge, signal) =>
    new Promise((resolve, reject) => {
      signal.throwIfAborted();
      function close() {
        signal.removeEventListener("abort", cancel);
        setStep(undefined);
      }
      function cancel() {
        close();
        reject(new AccountError("Verification canceled."));
      }
      signal.addEventListener("abort", cancel, { once: true });
      setStep({
        challenge,
        finish(session) {
          close();
          resolve(session);
        },
        cancel,
      });
    });
  return { verify, dialog: step && <VerifySignIn {...step} /> };
}

function VerifySignIn({ challenge, finish, cancel }: Challenge) {
  const action = useAccountAction();
  const { setup } = useAccountSetup();
  const recovery = challenge.factors.includes("recovery_code");
  const hasCode =
    challenge.status === "mfa_required" && (challenge.factors.includes("totp") || recovery);
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("code") ?? "");
    event.currentTarget.reset();
    void action.run(async (signal) => {
      const session = await signInSecondFactor(challenge.challenge, value);
      if (signal.aborted) await signOut(session.token).catch(() => undefined);
      else finish(session);
    });
  }
  return (
    <div className="app verification" data-theme="Match System">
      <Dialog title="Verify Your Sign In" close={cancel} dismissable={false}>
        <div className="dialog-body account-stack">
          {hasCode ? (
            <form method="post" className="account-stack" onSubmit={submit}>
              {recovery && (
                <p>
                  You can enter a second-factor recovery code saved before you lost your
                  authenticator. Each code works once. Your encrypted habits use a separate recovery
                  key.
                </p>
              )}
              <AccountField
                label={recovery ? "Authenticator or Recovery Code" : "Authenticator Code"}
                name="code"
                autoComplete="one-time-code"
                required
              />
              <AccountProblem message={action.error} />
              <button type="submit" className="primary" disabled={action.busy}>
                Verify
              </button>
            </form>
          ) : (
            <p role="alert">This sign-in requires a second step that Habits cannot complete.</p>
          )}
          {setup && (
            <details>
              <summary>Lost Your Second Factor?</summary>
              <RecoveryHelp setup={setup} mfa />
            </details>
          )}
          <button type="button" onClick={cancel}>
            Back to Sign In
          </button>
        </div>
      </Dialog>
    </div>
  );
}
