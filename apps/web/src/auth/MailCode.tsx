import { AccountError } from "@web/auth/client";
import { AccountField, AccountProblem, type useAccountAction, useClock } from "@web/auth/controls";
import { MailCaptcha, useMailCaptcha } from "@web/auth/MailCaptcha";
import type { MailCodeProof, MailCodeState } from "@web/auth/mail-code";
import { useState } from "react";

export function MailCode({
  mail,
  label,
  guidance,
  action,
  captchaRequired,
  send,
  redeem,
  useAnotherAddress,
}: {
  mail: MailCodeState;
  label: string;
  guidance: string;
  action: ReturnType<typeof useAccountAction>;
  captchaRequired: boolean;
  send: (email: string, signal: AbortSignal, captcha?: string) => Promise<void>;
  redeem: (proof: MailCodeProof, signal: AbortSignal) => Promise<void>;
  useAnotherAddress: () => void;
}) {
  const [selected, setSelected] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const [sending, setSending] = useState(false);
  const captcha = useMailCaptcha(captchaRequired && sending);
  const mostRecent = mail.requests[0];
  const current = mail.requests[selected];
  const clock = Math.max(useClock(true), mostRecent.sent);
  const readyIn = Math.max(0, Math.ceil((mostRecent.sent + 30_000 - clock) / 1000));
  const expiresIn = Math.max(0, Math.ceil((current.expires - clock) / 60_000));
  const hasEarlier = (mail.requests[selected + 1]?.expires ?? 0) > clock;
  return (
    <div className="account-stack">
      <form
        method="post"
        className="account-stack"
        onSubmit={(event) => {
          event.preventDefault();
          const code = String(new FormData(event.currentTarget).get("code") ?? "");
          if (!expiresIn) return;
          event.currentTarget.reset();
          void action.run(async (signal) => {
            setInvalid(false);
            try {
              await redeem({ email: mail.email, code, request: current.request }, signal);
            } catch (error) {
              if (
                !signal.aborted &&
                error instanceof AccountError &&
                error.code === "INVALID_CODE"
              ) {
                setInvalid(true);
              }
              throw error;
            }
          });
        }}
      >
        <p>{guidance}</p>
        <p>
          {expiresIn
            ? `The code expires in about ${expiresIn} min.`
            : "The code has expired. Request a new email."}
        </p>
        <AccountField
          label={label}
          name="code"
          autoComplete="one-time-code"
          maxLength={24}
          required
        />
        <button type="submit" className="primary" disabled={action.busy || !expiresIn}>
          Continue
        </button>
        {invalid && hasEarlier && (
          <button
            type="button"
            className="text-link"
            disabled={action.busy}
            onClick={() => {
              setSelected(selected + 1);
              setInvalid(false);
              action.clear();
            }}
          >
            Try an Earlier Email
          </button>
        )}
      </form>
      <AccountProblem message={action.error} />
      {sending && <MailCaptcha captcha={captcha} />}
      <div className="actions">
        <button
          type="button"
          disabled={action.busy || readyIn > 0 || !captcha.ready}
          onClick={() => {
            if (captchaRequired && !sending) {
              setSending(true);
              return;
            }
            void action.run((signal) => send(mail.email, signal, captcha.take()));
          }}
        >
          {readyIn ? `Resend in ${readyIn}s` : "Resend Email"}
        </button>
        <button
          type="button"
          className="text-link"
          disabled={action.pending}
          onClick={useAnotherAddress}
        >
          Use Another Address
        </button>
      </div>
    </div>
  );
}
