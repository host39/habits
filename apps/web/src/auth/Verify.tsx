import type { MfaChallengeResponse, SignInResponse, TotpSetupResponse } from "@rsauth/contracts";
import { FactorImpact, readTokenChoice } from "@web/auth/AccountFactors";
import {
  AccountError,
  beginAuthenticatorEnrollment,
  finishAuthenticatorEnrollment,
  signInSecondFactor,
  signInSecurityKey,
  signOut,
  type Verify,
} from "@web/auth/client";
import {
  AccountField,
  AccountProblem,
  useAccountAction,
  useAccountSetup,
} from "@web/auth/controls";
import { RecoveryHelp } from "@web/auth/Recovery";
import { supportsSecurityKeys } from "@web/auth/webauthn";
import { Dialog } from "@web/routes/home/Dialog";
import { QRCodeSVG } from "qrcode.react";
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
  const { setup, error, retry } = useAccountSetup();
  const [authenticator, setAuthenticator] = useState<TotpSetupResponse>();
  const enrolling = challenge.status === "mfa_enrollment_required";
  const factors = enrolling ? [] : challenge.factors;
  const hasSecurityKey = factors.includes("webauthn") && supportsSecurityKeys();
  const recovery = factors.includes("recovery_code");
  const hasCode = factors.includes("totp") || recovery;
  const complete = (verify: (signal: AbortSignal) => Promise<SignInResponse>) =>
    void action.run(async (signal) => {
      const session = await verify(signal);
      if (signal.aborted) await signOut(session.token).catch(() => undefined);
      else finish(session);
    });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const code = String(fields.get("code") ?? "");
    if (!enrolling) event.currentTarget.reset();
    complete((signal) =>
      enrolling
        ? finishAuthenticatorEnrollment(
            challenge.challenge,
            code,
            readTokenChoice(fields, setup?.accessTokenChoice === true),
            signal
          )
        : signInSecondFactor(challenge.challenge, code, signal)
    );
  }
  return (
    <div className="app verification" data-theme="Match System">
      <Dialog
        title={enrolling ? "Set Up an Authenticator" : "Verify Your Sign In"}
        close={cancel}
        dismissable={false}
      >
        <div className="dialog-body account-stack">
          {enrolling && !authenticator && (
            <>
              <p>Your account requires a second factor. Set up an authenticator app to continue.</p>
              <button
                type="button"
                className="primary"
                disabled={action.busy || !setup}
                onClick={() =>
                  void action.run(async (signal) => {
                    const next = await beginAuthenticatorEnrollment(challenge.challenge, signal);
                    if (!signal.aborted) setAuthenticator(next);
                  })
                }
              >
                Start Setup
              </button>
            </>
          )}
          {(hasCode || authenticator) && (
            <form method="post" className="account-stack" onSubmit={submit}>
              {authenticator && (
                <AuthenticatorSetup
                  authenticator={authenticator}
                  accessTokenChoice={setup?.accessTokenChoice === true}
                />
              )}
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
              <button type="submit" className="primary" disabled={action.busy}>
                {enrolling ? "Confirm Authenticator" : "Verify"}
              </button>
            </form>
          )}
          {hasSecurityKey && (
            <button
              type="button"
              disabled={action.busy}
              onClick={() => complete((signal) => signInSecurityKey(challenge.challenge, signal))}
            >
              Use a Security Key
            </button>
          )}
          {!enrolling && !hasCode && !hasSecurityKey && (
            <p role="alert">Use a browser that supports your enrolled security key.</p>
          )}
          <AccountProblem message={action.error} />
          {enrolling && error && <EnrollmentSetupProblem message={error} retry={retry} />}
          <SecondFactorHelp setup={setup} />
          <button type="button" onClick={cancel}>
            Back to Sign In
          </button>
        </div>
      </Dialog>
    </div>
  );
}

function SecondFactorHelp({ setup }: { setup?: Parameters<typeof RecoveryHelp>[0]["setup"] }) {
  if (!setup) return null;
  return (
    <details>
      <summary>Lost Your Second Factor?</summary>
      <RecoveryHelp setup={setup} mfa />
    </details>
  );
}

function EnrollmentSetupProblem({ message, retry }: { message: string; retry: () => void }) {
  return (
    <>
      <AccountProblem message={message} />
      <button type="button" onClick={retry}>
        Retry Setup
      </button>
    </>
  );
}

function AuthenticatorSetup({
  authenticator,
  accessTokenChoice,
}: {
  authenticator: TotpSetupResponse;
  accessTokenChoice: boolean;
}) {
  return (
    <>
      <p>Scan the QR code in your authenticator app or enter the setup key.</p>
      <div>
        <QRCodeSVG value={authenticator.uri} size={160} title="Authenticator setup QR code" />
      </div>
      <p>
        Setup key <code>{authenticator.secret}</code>
      </p>
      <FactorImpact choice={accessTokenChoice} />
    </>
  );
}
