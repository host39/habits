import logo from "@web/assets/images/habits-icon.svg";
import type { Account } from "@web/auth/AccountGate";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { awaitsEndConsent, securityKeysWork, type Unlock as Way } from "@web/habits/vault";
import type { Encryption } from "@web/routes/home/useHabits";
import { type FormEvent, useState } from "react";
import "@web/assets/styles/auth.css";

type Props = { account: NonNullable<Account>; encryption: Encryption };

type Start = (work: Parameters<Encryption["run"]>[0]) => Promise<void>;

function ConfirmEnd({ busy, start }: { busy: boolean; start: Start }) {
  return (
    <>
      <p>
        The server reports that encryption is off. Continue only if you turned it off yourself. The
        server can read what you save afterwards.
      </p>
      <button
        type="button"
        className="primary"
        disabled={busy}
        onClick={() => start((store, vault) => store.secure(async () => vault.forget()))}
      >
        Continue Without Encryption
      </button>
      <button type="button" disabled={busy} onClick={() => start((store) => store.load())}>
        Retry Sync
      </button>
    </>
  );
}

function Ways({ slots, busy, start }: { slots: Encryption["slots"]; busy: boolean; start: Start }) {
  const has = (kind: string) => slots.some((slot) => slot.kind === kind);
  const [recovery, setRecovery] = useState(false);
  const phrase = has("passphrase") && !recovery;
  const securityKey =
    securityKeysWork() &&
    slots.some((slot) => slot.kind === "security_key" && slot.rpId === location.hostname);
  const unlock = (way: Way) => start((store, vault) => store.secure(() => vault.unlock(way)));
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const secret = String(new FormData(event.currentTarget).get("secret"));
    void unlock(phrase ? { passphrase: secret } : { recovery: secret });
  }
  return (
    <>
      <p>
        Your habits are encrypted.
        {has("password") &&
          " Your sign-in password could not unlock them, which happens after a password reset."}
      </p>
      <form method="post" onSubmit={submit}>
        <label>
          {phrase ? "Passphrase" : "Recovery Key"}
          <input
            key={String(phrase)}
            type={phrase ? "password" : "text"}
            name="secret"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            required
            readOnly={busy}
          />
        </label>
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Please Wait…" : "Unlock"}
        </button>
      </form>
      {has("passphrase") && (
        <button type="button" disabled={busy} onClick={() => setRecovery(!recovery)}>
          {phrase ? "Use My Recovery Key" : "Use My Passphrase"}
        </button>
      )}
      {securityKey && (
        <button type="button" disabled={busy} onClick={() => unlock({ securityKey: true })}>
          Use A Security Key
        </button>
      )}
    </>
  );
}

/** Replaces the app while this device cannot read or send the account's habits. */
export default function Unlock({ account, encryption }: Props) {
  const { status, slots, run } = encryption;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const title = awaitsEndConsent(status) ? "Encryption Seems To Be Off" : "Unlock Habits";

  async function start(work: Parameters<Encryption["run"]>[0]) {
    if (busy) return;
    setBusy(true);
    setProblem("");
    setProblem(await run(work));
    setBusy(false);
  }

  return (
    <main className="app account-page" data-theme="Match System" aria-busy={busy}>
      <PageTitle page={title} />
      <div>
        <div className="brand">
          <img src={logo} alt="" />
          Habits
        </div>
        <h1>{title}</h1>
        {awaitsEndConsent(status) ? (
          <ConfirmEnd busy={busy} start={start} />
        ) : (
          <Ways slots={slots} busy={busy} start={start} />
        )}
        {problem && (
          <div role="alert" className="error-banner">
            {problem}
          </div>
        )}
        <button type="button" onClick={account.signOut}>
          Sign Out
        </button>
      </div>
    </main>
  );
}
