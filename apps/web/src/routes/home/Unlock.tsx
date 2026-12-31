import logo from "@web/assets/images/habits-icon.svg";
import type { Account } from "@web/auth/AccountGate";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { securityKeysWork, type Unlock as Way } from "@web/habits/vault";
import { RecoveryStep } from "@web/routes/home/Encryption";
import type { Encryption } from "@web/routes/home/useHabits";
import { ReceiveTransfer } from "@web/routes/home/VaultTransfer";
import { type FormEvent, useState } from "react";
import "@web/assets/styles/auth.css";

type Props = { account: NonNullable<Account>; encryption: Encryption };

type Start = (work: Parameters<Encryption["run"]>[0]) => Promise<void>;

function StartOver({
  account,
  busy,
  start,
}: {
  account: NonNullable<Account>;
  busy: boolean;
  start: Start;
}) {
  const [confirmed, setConfirmed] = useState(false);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    void start((store, vault) =>
      store.secure(async () => {
        await account.confirm(password);
        await vault.startOver();
      })
    );
  }
  return (
    <>
      {!confirmed ? (
        <button type="button" disabled={busy} onClick={() => setConfirmed(true)}>
          Start Over
        </button>
      ) : (
        <form method="post" onSubmit={submit}>
          <p>Starting over permanently deletes this account’s habits and check-ins.</p>
          <label>
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              readOnly={busy}
            />
          </label>
          <button type="submit" className="warning" disabled={busy}>
            Delete My Habits And Start Over
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirmed(false)}>
            Cancel
          </button>
        </form>
      )}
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
  const { status, slots, access, run } = encryption;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const title =
    status === "needs_recovery_key"
      ? "Save Your Recovery Key"
      : status === "started_over"
        ? "Account Started Over"
        : "Unlock Habits";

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
        {status === "needs_recovery_key" ? (
          <RecoveryStep
            label="Open Habits"
            use={(recovery) =>
              run((store, vault) => store.secure(() => vault.createWithRecovery(recovery)))
            }
          >
            <p>
              End-to-end encryption is on for new accounts on this server. Save your key before
              creating your first habit.
            </p>
          </RecoveryStep>
        ) : status === "started_over" ? (
          <>
            <p>This account started over. Its previous habits can no longer be opened.</p>
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                start((store, vault) => store.secure(() => vault.acknowledgeStartOver()))
              }
            >
              Open Account
            </button>
          </>
        ) : status === "unproven" ? (
          <>
            <p role="alert">
              The account’s key no longer matches this device. No changes were sent.
            </p>
            <button type="button" disabled={busy} onClick={() => start((store) => store.load())}>
              Retry Sync
            </button>
          </>
        ) : (
          <>
            <Ways slots={slots} busy={busy} start={start} />
            {access === "end_to_end" && <ReceiveTransfer encryption={encryption} disabled={busy} />}
            {access === "end_to_end" && <StartOver account={account} busy={busy} start={start} />}
          </>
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
