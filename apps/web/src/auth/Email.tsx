import type { Account } from "@web/auth/AccountGate";
import {
  type AccountConfirmation,
  AccountError,
  hasSecurityKey,
  requestSignInEmail,
  type Session,
  signInEmail,
  signOut,
  type Verify,
} from "@web/auth/client";
import {
  AccountCard,
  AccountField,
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

export function EmailSignIn({
  enabled,
  trusted,
  captchaRequired,
  verify,
  open,
}: {
  enabled: boolean;
  trusted: boolean;
  captchaRequired: boolean;
  verify: Verify;
  open: (session: Session, signal: AbortSignal) => Promise<void>;
}) {
  const [incoming] = useState(() => {
    const link = readLanding(accountPath.email);
    if (!link) return;
    return enabled && trusted && link.token ? link.token : null;
  });
  useLayoutEffect(forgetLanding, []);
  const [mail, setMail] = useState<MailCodeState>();
  const action = useAccountAction();
  const captcha = useMailCaptcha(captchaRequired && !incoming && !mail);
  const back = (
    <Link className="text-link" to={accountPath.signIn} onClick={forgetLanding}>
      Back to Sign In
    </Link>
  );
  if (incoming === null) {
    return (
      <AccountCard title="Link Unavailable">
        <p>Open the original link on the trusted sign-in site or request a new one.</p>
        {back}
      </AccountCard>
    );
  }
  if (!enabled) return <AccountCard title="Sign-In Link Unavailable">{back}</AccountCard>;
  const sendCode = async (email: string, signal: AbortSignal, proof?: string) => {
    const response = await requestSignInEmail(email, signal, proof);
    if (!signal.aborted) setMail((previous) => rememberMailCode(email, response, previous));
  };

  const redeem = async (proof: MailCodeProof | { token: string }, signal: AbortSignal) => {
    const session = await signInEmail(proof, (challenge) => verify(challenge, signal), signal);
    try {
      signal.throwIfAborted();
      await open(session, signal);
    } catch (error) {
      await signOut(session.token).catch(() => undefined);
      throw error;
    }
  };

  return (
    <AccountCard
      title={incoming ? "Continue Sign-In" : mail ? "Check Your Email" : "Sign In by Email"}
    >
      {incoming ? (
        <div className="account-stack">
          <AccountProblem message={action.error} />
          <button
            type="button"
            className="primary"
            disabled={action.busy}
            onClick={() => void action.run((signal) => redeem({ token: incoming }, signal))}
          >
            Continue
          </button>
        </div>
      ) : mail ? (
        <MailCode
          key={mail.requests[0].request}
          mail={mail}
          label="Sign-In Code"
          guidance="If email sign-in is available for this address, a sign-in code is on its way."
          action={action}
          captchaRequired={captchaRequired}
          send={sendCode}
          redeem={redeem}
          useAnotherAddress={() => {
            action.clear();
            setMail(undefined);
          }}
        />
      ) : (
        <form
          method="post"
          className="account-stack"
          onSubmit={(event) => {
            event.preventDefault();
            const address = String(new FormData(event.currentTarget).get("email") ?? "");
            void action.run((signal) => sendCode(address, signal, captcha.take()));
          }}
        >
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
            Send Sign-In Email
          </button>
        </form>
      )}
      {back}
    </AccountCard>
  );
}

export default function AccountEmail({ account }: { account: NonNullable<Account> }) {
  const { setup, error, retry } = useAccountSetup();
  if (error)
    return (
      <div>
        <AccountProblem message={error} />
        <button type="button" onClick={retry}>
          Try Again
        </button>
      </div>
    );
  if (!setup?.methods.includes("email")) return null;
  return <VerifiedAddressForm account={account} passwordRecovery={setup.passwordRecovery} />;
}

function VerifiedAddressForm({
  account,
  passwordRecovery,
}: {
  account: NonNullable<Account>;
  passwordRecovery: boolean;
}) {
  const action = useAccountAction();
  const [step, setStep] = useState<"address" | "factor" | "code">("address");
  const [address, setAddress] = useState("");
  const [removing, setRemoving] = useState(false);
  const [canUseKey, setCanUseKey] = useState(false);
  async function send(email: string, proof: AccountConfirmation, signal: AbortSignal) {
    try {
      await (removing
        ? account.removeAddress(proof, signal)
        : account.verifyAddress(email, proof, signal));
      if (signal.aborted) return;
      setStep(removing ? "address" : "code");
      setRemoving(false);
    } catch (error) {
      if (signal.aborted) return;
      if (!(error instanceof AccountError && error.code === "STEP_UP_REQUIRED")) throw error;
      setAddress(email);
      setStep("factor");
      setCanUseKey(await hasSecurityKey(account.request, signal).catch(() => false));
    }
  }
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    event.currentTarget.reset();
    void action.run(async (signal) => {
      if (step === "address") {
        return send(
          String(fields.get("email") ?? ""),
          { password: String(fields.get("currentPassword")) },
          signal
        );
      }
      if (step === "factor") return send(address, { code: String(fields.get("code")) }, signal);
      await account.confirmAddress(String(fields.get("code")), signal);
      if (!signal.aborted) setStep("address");
    });
  }
  return (
    <form className="account-stack address-form" method="post" onSubmit={submit}>
      {account.email && <p role="status">Verified email address: {account.email}</p>}
      {step === "factor" ? (
        <>
          <p>
            Use your authenticator or a single-use second-factor recovery code. Email codes and
            encrypted-data keys cannot verify this step.
          </p>
          <AccountField
            label="Authenticator or Recovery Code"
            name="code"
            autoComplete="one-time-code"
            required
          />
        </>
      ) : step === "code" ? (
        <>
          <p>Enter the code sent to your new address.</p>
          <AccountField
            label="Verification Code"
            name="code"
            autoComplete="one-time-code"
            required
          />
        </>
      ) : (
        <>
          <AddressFields removing={removing} passwordRecovery={passwordRecovery} />
          <AccountField
            label="Current Password"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            required
          />
        </>
      )}
      <AccountProblem message={action.error} />
      <div className="actions">
        <button type="submit" disabled={action.busy}>
          {removing
            ? "Confirm Removal"
            : step === "code"
              ? "Verify Email"
              : "Send Verification Code"}
        </button>
        {step === "factor" && canUseKey && (
          <button
            type="button"
            disabled={action.busy}
            onClick={() =>
              void action.run((signal) => send(address, { securityKey: true }, signal))
            }
          >
            Use a Security Key
          </button>
        )}
        {account.email && step === "address" && !removing && (
          <button
            type="button"
            disabled={action.busy}
            onClick={() => {
              action.clear();
              setRemoving(true);
            }}
          >
            Remove Verified Email
          </button>
        )}
        {(step !== "address" || removing) && (
          <button
            type="button"
            disabled={action.pending}
            onClick={() => {
              action.clear();
              setStep("address");
              setRemoving(false);
            }}
          >
            {removing ? "Cancel Removal" : "Use Another Address"}
          </button>
        )}
      </div>
    </form>
  );
}

function AddressFields({
  removing,
  passwordRecovery,
}: {
  removing: boolean;
  passwordRecovery: boolean;
}) {
  return (
    <>
      {removing ? (
        <p>
          Removing this address ends other sessions and access tokens. The address can no longer
          sign in or recover this account.
        </p>
      ) : (
        <>
          <p>
            Verify an email address to sign in by email
            {passwordRecovery && " and recover your password"}.
          </p>
          <AccountField
            label="Email Address"
            name="email"
            type="email"
            autoComplete="email"
            required
          />
        </>
      )}
    </>
  );
}
