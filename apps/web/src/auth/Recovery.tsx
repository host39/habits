import {
  type EnrollmentResponse,
  enrollPassword,
  type PasswordSetResponse,
  type SetupStatusResponse,
} from "@rsauth/contracts";

import { accountPost, redeemRecoveryProof, requestRecoveryEmail } from "@web/auth/client";
import {
  AccountCard,
  AccountField,
  AccountLoading,
  AccountProblem,
  useAccountAction,
  useAccountSetup,
} from "@web/auth/controls";
import { MailCaptcha, useMailCaptcha } from "@web/auth/MailCaptcha";
import { MailCode } from "@web/auth/MailCode";
import { type MailCodeProof, type MailCodeState, rememberMailCode } from "@web/auth/mail-code";
import { accountPath, forgetLanding, readLanding } from "@web/auth/paths";

import { type SubmitEvent, useLayoutEffect, useState } from "react";
import { Link } from "react-router-dom";

type RecoveryStep =
  | { kind: "invalid" | "disabled" }
  | { kind: "email" }
  | { kind: "code"; mail: MailCodeState }
  | { kind: "link"; token: string }
  | { kind: "password"; token: string; access?: EnrollmentResponse }
  | { kind: "done"; access: PasswordSetResponse };

const back = (
  <Link className="text-link" to={accountPath.signIn} onClick={forgetLanding}>
    Back to Sign In
  </Link>
);

export function RecoveryHelp({
  setup,
  mfa = false,
}: {
  setup: SetupStatusResponse;
  mfa?: boolean;
}) {
  const external = setup.methods.some(
    (method) => !["password", "email", "passkey"].includes(method)
  );
  const options = [
    !mfa && setup.methods.includes("email")
      ? "If email sign-in is available to you, request a new sign-in code."
      : null,
    !mfa && setup.methods.includes("passkey")
      ? "If you have another registered passkey, try signing in with it."
      : null,
    external
      ? "For a managed account, ask your identity provider for help restoring access."
      : null,
    setup.administratorPasswordEnrollment && !mfa
      ? "Your administrator may be able to issue an enrollment link after verifying your identity."
      : null,
    setup.administratorMfaReset && mfa
      ? "Your administrator may be able to reset your second factor after verifying your identity."
      : null,
  ].filter(Boolean);
  return (
    <div className="account-stack">
      {options.map((option) => (
        <p key={option}>{option}</p>
      ))}
      <p>If you have no supported proof or approved help, account recovery is unavailable.</p>
    </div>
  );
}

function AccessNotice({ access }: { access: PasswordSetResponse | EnrollmentResponse }) {
  return (
    <div className="account-stack">
      {!!access.passkeysEnded && (
        <p>
          {access.passkeysEnded} sign-in{" "}
          {access.passkeysEnded === 1 ? "passkey was" : "passkeys were"} removed. Register
          replacements in account security after you sign in.
        </p>
      )}
      {access.signInEmail && <p>Email sign-in is still available at {access.signInEmail}.</p>}
      {access.contentNeedsKey ? (
        <p>
          Encrypted data requires an existing unlock method, such as a recovery key or an unlocked
          device. To update a stale password slot, sign in with your new password, then unlock your
          habits with your recovery key, passphrase or security key before reloading.
        </p>
      ) : (
        <p>Your encrypted data stays in place.</p>
      )}
    </div>
  );
}

function NewPassword({
  onPassword,
  busy,
  error,
}: {
  onPassword: (password: string) => void;
  busy: boolean;
  error?: string;
}) {
  const [mismatch, setMismatch] = useState(false);
  const send = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    if (password !== data.get("confirmation")) {
      setMismatch(true);
      return;
    }
    setMismatch(false);
    event.currentTarget.reset();
    onPassword(password);
  };
  return (
    <form
      method="post"
      className="account-stack"
      onSubmit={send}
      aria-label="Choose a New Password"
    >
      <AccountField
        label="New Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
      />
      <AccountField
        label="Confirm New Password"
        name="confirmation"
        type="password"
        autoComplete="new-password"
        aria-invalid={mismatch || undefined}
        required
      />
      <AccountProblem message={mismatch ? "The passwords do not match." : error} />
      <button type="submit" className="primary" disabled={busy}>
        Set Password
      </button>
    </form>
  );
}

function initialStep(administrator: boolean): RecoveryStep {
  const incoming = readLanding(administrator ? accountPath.enroll : accountPath.recover);
  if (!incoming) return administrator ? { kind: "disabled" } : { kind: "email" };
  if (!incoming.token) return { kind: "invalid" };
  return { kind: administrator ? "password" : "link", token: incoming.token };
}

export function RecoveryPage({
  administrator,
  revoked,
}: {
  administrator: boolean;
  revoked: (id: string) => Promise<void>;
}) {
  const [step, setStep] = useState(() => initialStep(administrator));
  useLayoutEffect(forgetLanding, []);
  const { setup, error, retry } = useAccountSetup(step.kind !== "invalid");
  const action = useAccountAction();
  const captcha = useMailCaptcha(Boolean(setup?.emailCaptcha) && step.kind === "email");
  const invalid = step.kind === "invalid" || ("token" in step && setup && !setup.trusted);
  const disabled =
    step.kind === "disabled" ||
    action.status === 403 ||
    setup?.needsSetup ||
    (setup && !(administrator ? setup.administratorPasswordEnrollment : setup.passwordRecovery));
  useLayoutEffect(() => {
    if ("token" in step && (invalid || disabled))
      setStep({ kind: invalid ? "invalid" : "disabled" });
  }, [invalid, disabled, step]);

  if (invalid) {
    return (
      <AccountCard title="Link Unavailable">
        <div className="account-stack">
          <p>Open the original link on the trusted sign-in site or request a new one.</p>
          {back}
        </div>
      </AccountCard>
    );
  }
  if (!setup) return <AccountLoading error={error} retry={retry} />;
  if (disabled) {
    return (
      <AccountCard title="Recovery Unavailable">
        <div className="account-stack">
          <AccountProblem message={action.error} />
          <RecoveryHelp setup={setup} mfa={action.status === 403} />
          {back}
        </div>
      </AccountCard>
    );
  }

  const sendCode = async (email: string, signal: AbortSignal, proof?: string) => {
    const response = await requestRecoveryEmail(email, signal, proof);
    if (!signal.aborted) {
      setStep((previous) => ({
        kind: "code",
        mail: rememberMailCode(
          email,
          response,
          previous.kind === "code" ? previous.mail : undefined
        ),
      }));
    }
  };
  const redeem = async (proof: MailCodeProof | { token: string }, signal: AbortSignal) => {
    const response = await redeemRecoveryProof(proof, signal);
    await revoked(response.user.id).catch(() => undefined);
    if (signal.aborted) return;
    setStep({ kind: "password", token: response.enrollment, access: response });
  };
  const reset = () => {
    forgetLanding();
    action.clear();
    setStep({ kind: "email" });
  };
  switch (step.kind) {
    case "email":
      return (
        <AccountCard title="Recover Your Password">
          <form
            method="post"
            className="account-stack"
            onSubmit={(event) => {
              event.preventDefault();
              const email = String(new FormData(event.currentTarget).get("email") ?? "");
              void action.run((signal) => sendCode(email, signal, captcha.take()));
            }}
          >
            <p>Enter your verified account email address.</p>
            <AccountField
              label="Email Address"
              name="email"
              type="email"
              autoComplete="email"
              required
            />
            <MailCaptcha captcha={captcha} />
            <AccountProblem message={action.error} />
            <button type="submit" className="primary" disabled={action.busy || !captcha.ready}>
              Send Recovery Email
            </button>
          </form>
          {back}
        </AccountCard>
      );
    case "code":
      return (
        <AccountCard title="Check Your Email">
          <MailCode
            key={step.mail.requests[0].request}
            mail={step.mail}
            label="Recovery Code"
            guidance="If the address is eligible, you'll receive a recovery code and link. Enter the code or open the link in your email."
            action={action}
            captchaRequired={setup.emailCaptcha}
            send={sendCode}
            redeem={redeem}
            useAnotherAddress={reset}
          />
          {back}
        </AccountCard>
      );
    case "link":
      return (
        <AccountCard title="Continue Password Recovery">
          <div className="account-stack">
            <p>Continue to redeem your recovery link and choose a new password.</p>
            <AccountProblem message={action.error} />
            <div className="actions">
              <button
                type="button"
                className="primary"
                disabled={action.busy}
                onClick={() => void action.run((signal) => redeem({ token: step.token }, signal))}
              >
                Continue
              </button>
              <button type="button" disabled={action.pending} onClick={reset}>
                Request a New Email
              </button>
            </div>
            {back}
          </div>
        </AccountCard>
      );
    case "password":
      return (
        <AccountCard title="Choose a New Password">
          <div className="account-stack">
            {step.access && (
              <>
                <p>
                  Existing sessions were signed out. Your old password still works until you set a
                  new one.
                </p>
                <AccessNotice access={step.access} />
              </>
            )}
            {administrator && (
              <p>Use the enrollment link your administrator sent after verifying your identity.</p>
            )}
            <NewPassword
              busy={action.busy}
              error={action.error}
              onPassword={(password) => {
                void action.run(async (signal) => {
                  const opaque = await import("@serenity-kit/opaque");
                  await opaque.ready;
                  const updated = await enrollPassword(
                    accountPost(signal),
                    opaque.client,
                    step.token,
                    password,
                    setup.passwordMinLength
                  );
                  if (signal.aborted) return;
                  forgetLanding();
                  setStep({
                    kind: "done",
                    access: {
                      ...updated,
                      passkeysEnded: updated.passkeysEnded + (step.access?.passkeysEnded ?? 0),
                    },
                  });
                });
              }}
            />
            {!administrator && (
              <button type="button" className="text-link" disabled={action.pending} onClick={reset}>
                Request a New Email
              </button>
            )}
            {back}
          </div>
        </AccountCard>
      );
    case "done":
      return (
        <AccountCard title="Password Updated">
          <div className="account-stack">
            <p role="status">
              Sign in with your new password and complete any required second step.
            </p>
            <AccessNotice access={step.access} />
            <Link to={accountPath.signIn} className="primary preview-button">
              Sign In
            </Link>
          </div>
        </AccountCard>
      );
  }
}
