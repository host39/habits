import type { Account } from "@web/auth/AccountGate";
import { exportFile } from "@web/habits/preferences";
import { explain, loadCrypto, securityKeysWork } from "@web/habits/vault";
import { Dialog } from "@web/routes/home/Dialog";
import type { Encryption } from "@web/routes/home/useHabits";
import { ApproveTransfer } from "@web/routes/home/VaultTransfer";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import "@web/assets/styles/encryption.css";

type Open = "transfer" | "devices" | "replace" | "recovery" | "passphrase" | "security";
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
  close?: () => void;
  disabled?: boolean;
}) {
  return (
    <div className="actions">
      {close && (
        <button type="button" onClick={close}>
          Cancel
        </button>
      )}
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
  close?: () => void;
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
export function RecoveryStep({
  label,
  close,
  use,
  children,
}: {
  label: string;
  close?: () => void;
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

/** Opting out of server access replaces its key and gives this person a recovery key. */
function DevicesOnly({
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
        label={replace ? "Replace Key" : "Enable End-to-End Encryption"}
        close={close}
        use={async (recovery) => {
          const problem = await encryption.run((store, vault) =>
            store.secure(() => vault.rotate(recovery, password))
          );
          if (!problem) close();
          return problem;
        }}
      />
    );
  return (
    <Step label="Continue" close={close} work={confirm}>
      <p>
        {replace
          ? "The old recovery key will stop working. Save the new one and unlock your other devices again."
          : "This protects what you write from now on. Server jobs cannot open your habits. Save a recovery key for new devices and password resets."}
      </p>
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
  transfer: "Unlock Another Device",
  devices: "Enable End-to-End Encryption",
  replace: "Replace Encryption Key",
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
  const [switching, setSwitching] = useState(false);
  const devicesOnly = encryption.access === "end_to_end";
  const close = () => setDialog(null);
  async function work(run: Parameters<Encryption["run"]>[0]) {
    setProblem("");
    setProblem(await encryption.run(run));
  }
  const step = { encryption, close };
  return (
    <>
      <Row
        label="Enable End-to-End Encryption"
        note={
          devicesOnly
            ? "Only your devices can open your data. The server cannot help you get it back."
            : "Your data is encrypted and the server can open it, so signing in is all you need on a new device."
        }
      >
        <input
          type="checkbox"
          role="switch"
          className="switch"
          aria-label="Enable End-to-End Encryption"
          aria-checked={devicesOnly}
          checked={devicesOnly}
          disabled={switching}
          onChange={async (event) => {
            event.currentTarget.checked = devicesOnly;
            if (!devicesOnly) {
              setDialog("devices");
              return;
            }
            setSwitching(true);
            await work((store, vault) => store.secure(() => vault.allowServer()));
            setSwitching(false);
          }}
        />
      </Row>
      {encryption.reencrypting && (
        <Row label="Re-encryption In Progress" note="Keep Habits open and sync to finish.">
          <button type="button" onClick={() => work((store) => store.load())}>
            Retry Sync
          </button>
        </Row>
      )}
      {devicesOnly && (
        <>
          <Row label="Unlock Another Device">
            <button type="button" onClick={() => setDialog("transfer")}>
              Scan QR Code
            </button>
          </Row>
          <Ways encryption={encryption} open={setDialog} work={work} />
          <Row label="Encryption Key">
            <button type="button" onClick={() => setDialog("replace")}>
              Replace
            </button>
          </Row>
        </>
      )}
      <Problem text={problem} />
      {dialog && (
        <Dialog title={titles[dialog]} close={close} dismissable={false}>
          {(dialog === "devices" || dialog === "replace") && (
            <DevicesOnly {...step} account={account} replace={dialog === "replace"} />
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
          {dialog === "transfer" && <ApproveTransfer {...step} account={account} />}
          {dialog === "passphrase" && <Passphrase {...step} />}
          {dialog === "security" && <SecurityKey {...step} />}
        </Dialog>
      )}
    </>
  );
}
