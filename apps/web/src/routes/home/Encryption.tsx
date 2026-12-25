import type { Account } from "@web/auth/AccountGate";
import { exportFile } from "@web/habits/preferences";
import { explain, loadCrypto, securityKeysWork } from "@web/habits/vault";
import { Dialog } from "@web/routes/home/Dialog";
import type { Encryption } from "@web/routes/home/useHabits";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import "@web/assets/styles/encryption.css";

type Open = "on" | "key" | "off" | "recovery" | "passphrase" | "security";
type StepProps = { encryption: Encryption; close: () => void };

function Problem({ text }: { text: string }) {
  return (
    text && (
      <div role="alert" className="error-banner">
        {text}
      </div>
    )
  );
}

function Actions({
  busy,
  label,
  close,
  disabled,
}: {
  busy: boolean;
  label: string;
  close: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="actions">
      <button type="button" onClick={close}>
        Cancel
      </button>
      <button type="submit" className="primary" disabled={busy || disabled}>
        {busy ? "Please Wait…" : label}
      </button>
    </div>
  );
}

/** A form that shows what went wrong and closes once its work is done. */
function Step({
  label,
  close,
  disabled,
  work,
  children,
}: {
  label: string;
  close: () => void;
  disabled?: boolean;
  /** Returns what went wrong, or an empty text. */
  work: (fields: FormData) => Promise<string>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setProblem("");
    setProblem(await work(fields));
    setBusy(false);
  }
  return (
    <form method="post" className="dialog-body encryption-step" onSubmit={submit}>
      {children}
      <Problem text={problem} />
      <Actions busy={busy} label={label} close={close} disabled={disabled} />
    </form>
  );
}

/** Shows a new recovery key. The key is only used once the person says that it is saved. */
function RecoveryStep({
  label,
  close,
  use,
  children,
}: {
  label: string;
  close: () => void;
  use: (recovery: string) => Promise<string>;
  children?: ReactNode;
}) {
  const [recovery, setRecovery] = useState("");
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let cancelled = false;
    loadCrypto().then(
      (crypto) => {
        if (!cancelled) setRecovery((made) => made || crypto.newRecoveryKey());
      },
      (error: unknown) => {
        if (!cancelled) setProblem(explain(error));
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(recovery);
      setCopied(true);
    } catch {
      setProblem("Could not copy. Select the key and copy it yourself.");
    }
  }
  return (
    <Step label={label} close={close} disabled={!saved || !recovery} work={() => use(recovery)}>
      {children}
      <p>
        This recovery key opens your habits when nothing else does. It is shown only once, and
        nobody can send you another. Keep it in a password manager or on paper.
      </p>
      <output className="recovery-key mono" aria-label="Recovery Key">
        {recovery || "Preparing…"}
      </output>
      <div className="actions">
        <button type="button" disabled={!recovery} onClick={copy}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          disabled={!recovery}
          onClick={() =>
            exportFile(
              "habits-recovery-key.txt",
              `Habits recovery key for ${location.host}\n\n${recovery}\n`,
              "text/plain"
            )
          }
        >
          Download
        </button>
      </div>
      <label className="tick">
        <input
          type="checkbox"
          checked={saved}
          disabled={!recovery}
          onChange={(event) => setSaved(event.target.checked)}
        />
        I Saved My Recovery Key
      </label>
      <Problem text={problem} />
    </Step>
  );
}

/** Turns encryption on, or replaces the key of an encrypted account. */
function NewKey({
  account,
  encryption,
  close,
  replace,
}: StepProps & { account: NonNullable<Account>; replace: boolean }) {
  const [password, setPassword] = useState<boolean | null>(null);
  async function confirm(fields: FormData) {
    try {
      await account.confirm(String(fields.get("password")));
      setPassword(fields.has("unlock"));
      return "";
    } catch (error) {
      return explain(error);
    }
  }
  if (password !== null)
    return (
      <RecoveryStep
        label={replace ? "Replace Key" : "Turn On Encryption"}
        close={close}
        use={async (recovery) => {
          const problem = await encryption.run((store) => store.encrypt(recovery, password));
          if (!problem) close();
          return problem;
        }}
      />
    );
  return (
    <Step label="Continue" close={close} work={confirm}>
      {replace ? (
        <p>
          A new key encrypts every habit again. Your old recovery key stops working, and you add
          your passphrase and security keys again afterwards. Do this when somebody may have learned
          one of them.
        </p>
      ) : (
        <>
          <p>
            Habit names, schedules, goals and check-ins are encrypted on your devices. The server
            keeps them and cannot read them. It still sees how many records you have and when they
            change.
          </p>
          <ul>
            <li>
              Server backups made before you turn on encryption can still contain readable habits.
            </li>
            <li>Taskies and Milestones stop showing and updating your habits.</li>
            <li>Other programs cannot read or change your habits through the server.</li>
            <li>Every device needs a way to unlock after you sign in.</li>
            <li>
              <strong>
                If you lose every way to unlock, your habits are lost. Nobody can restore them.
              </strong>
            </li>
          </ul>
        </>
      )}
      <label>
        Password
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          required
          maxLength={256}
        />
      </label>
      <label className="tick">
        <input type="checkbox" name="unlock" defaultChecked />
        Unlock With My Sign-In Password
      </label>
      <small>
        Signing in then unlocks your habits too, but whoever controls the server could try to guess
        your password. Without this, you unlock with your recovery key, or with a passphrase or
        security key that you add later. A password reset ends this way to unlock.
      </small>
    </Step>
  );
}

function Passphrase({ encryption, close }: StepProps) {
  return (
    <Step
      label="Add Passphrase"
      close={close}
      work={async (fields) => {
        const passphrase = String(fields.get("passphrase"));
        if (passphrase !== fields.get("again")) return "The two passphrases differ.";
        const problem = await encryption.run((store, vault) =>
          store.secure(() => vault.addPassphrase(passphrase))
        );
        if (!problem) close();
        return problem;
      }}
    >
      <p>Use at least 12 characters, and not your sign-in password.</p>
      <label>
        Passphrase
        <input
          type="password"
          name="passphrase"
          autoComplete="new-password"
          required
          minLength={12}
        />
      </label>
      <label>
        Type It Again
        <input type="password" name="again" autoComplete="new-password" required />
      </label>
    </Step>
  );
}

function SecurityKey({ encryption, close }: StepProps) {
  return (
    <Step
      label="Add Security Key"
      close={close}
      work={async (fields) => {
        const problem = await encryption.run((store, vault) =>
          store.secure(() => vault.addSecurityKey(String(fields.get("name"))))
        );
        if (!problem) close();
        return problem;
      }}
    >
      <p>
        Your browser asks for the key two times, once to add it and once to check that it unlocks.
        It works on this address only.
      </p>
      <label>
        Name
        <input name="name" autoComplete="off" maxLength={64} placeholder="Security Key" />
      </label>
    </Step>
  );
}

const titles: Record<Open, string> = {
  on: "Turn On Encryption",
  key: "Replace Key",
  off: "Turn Off Encryption",
  recovery: "Replace Recovery Key",
  passphrase: "Add Passphrase",
  security: "Add Security Key",
};

function Row({ label, note, children }: { label: string; note?: string; children: ReactNode }) {
  return (
    <div className="setting">
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <div>{children}</div>
    </div>
  );
}

/** The ways to unlock. The recovery key can be replaced but never removed. */
function Ways({
  encryption,
  open,
  work,
}: {
  encryption: Encryption;
  open: (dialog: Open) => void;
  work: (run: Parameters<Encryption["run"]>[0]) => void;
}) {
  const { slots } = encryption;
  const password = slots.find(({ kind }) => kind === "password");
  const passphrase = slots.find(({ kind }) => kind === "passphrase");
  const remove = (id: string, label: string) => (
    <button
      type="button"
      className="warning"
      aria-label={`Remove ${label}`}
      onClick={() => work((store, vault) => store.secure(() => vault.remove(id)))}
    >
      Remove
    </button>
  );
  return (
    <>
      <Row label="Recovery Key" note="Always On">
        <button type="button" onClick={() => open("recovery")}>
          Replace
        </button>
      </Row>
      <Row label="Sign-In Password" note={password ? "Unlocks When You Sign In" : undefined}>
        {password ? (
          remove(password.id, "Sign-In Password")
        ) : (
          <button
            type="button"
            onClick={() => work((store, vault) => store.secure(() => vault.addPassword()))}
          >
            Use My Password
          </button>
        )}
      </Row>
      <Row label="Passphrase">
        {passphrase ? (
          remove(passphrase.id, "Passphrase")
        ) : (
          <button type="button" onClick={() => open("passphrase")}>
            Add
          </button>
        )}
      </Row>
      {slots
        .filter(({ kind }) => kind === "security_key")
        .map(({ id, label, rpId }) => (
          <Row key={id} label={label} note={`Security Key For ${rpId}`}>
            {remove(id, label)}
          </Row>
        ))}
      {securityKeysWork() && (
        <Row label="Security Keys">
          <button type="button" onClick={() => open("security")}>
            Add
          </button>
        </Row>
      )}
    </>
  );
}

export default function EncryptionSettings({
  account,
  encryption,
}: {
  account: NonNullable<Account>;
  encryption: Encryption;
}) {
  const [dialog, setDialog] = useState<Open | null>(null);
  const [problem, setProblem] = useState("");
  const on = encryption.status === "unlocked";
  const close = () => setDialog(null);
  async function work(run: Parameters<Encryption["run"]>[0]) {
    setProblem("");
    setProblem(await encryption.run(run));
  }
  const step = { encryption, close };
  return (
    <>
      <Row
        label="End-To-End Encryption"
        note={on ? "Only Your Devices Can Read Your Habits" : "The Server Can Read Your Habits"}
      >
        <button
          type="button"
          className={on ? "warning" : undefined}
          onClick={() => setDialog(on ? "off" : "on")}
        >
          {on ? "Turn Off" : "Turn On"}
        </button>
      </Row>
      {on && (
        <>
          <Ways encryption={encryption} open={setDialog} work={work} />
          <Row label="Encryption Key" note="Encrypts Every Habit Again">
            <button type="button" onClick={() => setDialog("key")}>
              Replace
            </button>
          </Row>
        </>
      )}
      <Problem text={problem} />
      {dialog && (
        <Dialog title={titles[dialog]} close={close} dismissable={false}>
          {(dialog === "on" || dialog === "key") && (
            <NewKey {...step} account={account} replace={dialog === "key"} />
          )}
          {dialog === "recovery" && (
            <RecoveryStep
              label="Replace Recovery Key"
              close={close}
              use={async (recovery) => {
                const failed = await encryption.run((store, vault) =>
                  store.secure(() => vault.replaceRecovery(recovery))
                );
                if (!failed) close();
                return failed;
              }}
            >
              <p>Your old recovery key stops working.</p>
            </RecoveryStep>
          )}
          {dialog === "passphrase" && <Passphrase {...step} />}
          {dialog === "security" && <SecurityKey {...step} />}
          {dialog === "off" && (
            <Step
              label="Turn Off Encryption"
              close={close}
              work={async () => {
                const failed = await encryption.run((store) => store.decrypt());
                if (!failed) close();
                return failed;
              }}
            >
              <p>
                Your habits are stored readable on the server again, and linked apps can use them.
                Keep this page open until it is done. If it is interrupted, turn encryption off
                again to finish.
              </p>
            </Step>
          )}
        </Dialog>
      )}
    </>
  );
}
