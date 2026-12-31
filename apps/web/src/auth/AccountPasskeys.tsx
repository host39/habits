import {
  type AccessTokenChoice,
  authRoutes,
  factorRemovalRequestSchema,
  mfaCodeRequestSchema,
  type PasskeyResponse,
  passkeyBodySchema,
  passkeyListBodySchema,
  passkeyRenameRequestSchema,
  webauthnCreationBodySchema,
  webauthnRegisterBeginRequestSchema,
  webauthnRegisterRequestSchema,
} from "@rsauth/contracts";
import { FactorCodeField, FactorImpact, readTokenChoice } from "@web/auth/AccountFactors";
import type { Account } from "@web/auth/AccountGate";
import AccountMfa from "@web/auth/AccountMfa";
import {
  AccountError,
  checkAccountResponse,
  securityKeyProof,
  securityKeyStepUp,
} from "@web/auth/client";
import {
  AccountField,
  AccountProblem,
  useAccountAction,
  useAccountSetup,
} from "@web/auth/controls";
import { createSecurityCredential, supportsSecurityKeys } from "@web/auth/webauthn";
import { useEffect, useState } from "react";

type Authenticated = NonNullable<Account>;
type KeyList =
  | { state: "loading" | "unavailable" | "failed" }
  | { state: "ready"; keys: PasskeyResponse[]; refreshing?: boolean };
type Operation =
  { kind: "add"; signIn: boolean } | { kind: "rename" | "remove"; key: PasskeyResponse };
type KeyFields = { label?: string; accessTokens?: AccessTokenChoice };
type Step =
  { stage: "edit"; draft?: KeyFields } | { stage: "password" | "step-up"; draft: KeyFields };

function useKeyList(account: Authenticated, revision: number, advertised: boolean): KeyList {
  const [result, setResult] = useState<{
    account: Authenticated;
    revision: number;
    list: KeyList;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    function show(list: KeyList) {
      if (!signal.aborted) setResult({ account, revision, list });
    }
    async function load() {
      const response = await account.request(`/api${authRoutes.passkeys}`, { signal });
      if (response.status === 404 && !advertised) {
        show({ state: "unavailable" });
        return;
      }
      await checkAccountResponse(response);
      const { items } = passkeyListBodySchema.parse(await response.json());
      show({ state: "ready", keys: items });
    }
    void load().catch(() => show({ state: "failed" }));
    return () => controller.abort();
  }, [account, revision, advertised]);

  if (result?.account !== account) return { state: "loading" };
  if (result.revision === revision) return result.list;
  return result.list.state === "ready"
    ? { ...result.list, refreshing: true }
    : { state: "loading" };
}

async function request(
  account: Authenticated,
  route: string,
  method: "POST" | "PATCH" | "DELETE",
  body: unknown,
  signal: AbortSignal
) {
  const response = await account.request(`/api${route}`, {
    method,
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  await checkAccountResponse(response);
  return response;
}

async function register(
  account: Authenticated,
  signIn: boolean,
  draft: KeyFields,
  signal: AbortSignal
) {
  const passkey = signIn || undefined;
  const begin = await request(
    account,
    authRoutes.webauthnRegisterBegin,
    "POST",
    webauthnRegisterBeginRequestSchema.parse({ passkey }),
    signal
  );
  const { data } = webauthnCreationBodySchema.parse(await begin.json());
  const credential = await createSecurityCredential(data, signal);
  const finish = await request(
    account,
    authRoutes.webauthnRegisterFinish,
    "POST",
    webauthnRegisterRequestSchema.parse({ ...draft, credential, passkey }),
    signal
  );
  passkeyBodySchema.parse(await finish.json());
}

function keyType(signIn: boolean) {
  return signIn ? "Passkey" : "Security Key";
}

function readDraft(operation: Operation, fields: FormData, choice: boolean): KeyFields {
  if (operation.kind === "remove") return { accessTokens: readTokenChoice(fields, choice) };
  const { label } = passkeyRenameRequestSchema.parse({ label: fields.get("label") });
  return {
    label,
    accessTokens: operation.kind === "add" ? readTokenChoice(fields, choice) : undefined,
  };
}

function formTitle(operation: Operation) {
  if (operation.kind === "add") return `Add ${keyType(operation.signIn)}`;
  if (operation.kind === "remove") return `Remove ${keyType(operation.key.signIn)}`;
  return `Rename ${keyType(operation.key.signIn)}`;
}

async function applyChange(
  account: Authenticated,
  operation: Operation,
  draft: KeyFields,
  fields: FormData,
  signal: AbortSignal
) {
  if (operation.kind === "add") {
    await register(account, operation.signIn, draft, signal);
    return `${keyType(operation.signIn)} added. Save recovery codes if you don’t have them.`;
  }
  const route = authRoutes.passkey(operation.key.id);
  const key = keyType(operation.key.signIn);
  if (operation.kind === "rename") {
    await request(account, route, "PATCH", passkeyRenameRequestSchema.parse(draft), signal);
    return `${key} renamed.`;
  }
  const proof =
    fields.get("proof") === "key"
      ? { credential: await securityKeyProof(account.request, signal) }
      : { code: fields.get("code") };
  const body = factorRemovalRequestSchema.parse({ ...proof, accessTokens: draft.accessTokens });
  await request(account, route, "DELETE", body, signal);
  return `${key} removed.`;
}

async function stepUp(account: Authenticated, fields: FormData, signal: AbortSignal) {
  if (fields.get("proof") === "key") {
    await securityKeyStepUp(account.request, signal);
    return;
  }
  const proof = mfaCodeRequestSchema.parse({ code: fields.get("code") });
  await request(account, authRoutes.mfaStepUp, "POST", proof, signal);
}

function approvalStep(error: unknown, operation: Operation, step: Step, draft: KeyFields): Step {
  if (!(error instanceof AccountError)) throw error;
  if (error.code === "REAUTH_REQUIRED" && operation.kind === "add" && step.stage !== "password") {
    return { stage: "password", draft };
  }
  if (error.code === "STEP_UP_REQUIRED" && step.stage !== "step-up") {
    return { stage: "step-up", draft };
  }
  throw error;
}

function focusKeyForm(form: HTMLFormElement | null) {
  form?.querySelector<HTMLElement>("input, select, button")?.focus();
}

function KeyForm({
  account,
  operation,
  choice,
  canUseKey,
  close,
  saved,
}: {
  account: Authenticated;
  operation: Operation;
  choice: boolean;
  canUseKey: boolean;
  close: () => void;
  saved: (message: string) => void;
}) {
  const [step, setStep] = useState<Step>({ stage: "edit" });
  const action = useAccountAction();
  const isRemoval = operation.kind === "remove";
  const needsFactor = step.stage === "step-up" || (isRemoval && step.stage === "edit");
  const title = formTitle(operation);

  async function submit(fields: FormData, signal: AbortSignal) {
    const entered = step.stage === "edit" ? readDraft(operation, fields, choice) : step.draft;
    if (step.stage === "password") {
      await account.confirmPassword(String(fields.get("password")), signal);
    }
    if (step.stage === "step-up") {
      await stepUp(account, fields, signal);
      signal.throwIfAborted();
      if (isRemoval) {
        setStep({ stage: "edit", draft: entered });
        return;
      }
    }
    try {
      const message = await applyChange(account, operation, entered, fields, signal);
      signal.throwIfAborted();
      saved(message);
    } catch (error) {
      signal.throwIfAborted();
      setStep(approvalStep(error, operation, step, entered));
    }
  }

  return (
    <form
      key={step.stage}
      ref={focusKeyForm}
      method="post"
      className="account-stack address-form"
      aria-label={title}
      aria-busy={action.pending}
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form, event.nativeEvent.submitter);
        const secret = form.elements.namedItem(step.stage === "password" ? "password" : "code");
        if (secret instanceof HTMLInputElement) secret.value = "";
        void action.run((signal) => submit(fields, signal));
      }}
    >
      {step.stage === "password" && (
        <AccountField
          label="Current Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      )}
      {step.stage === "step-up" && (
        <p>
          Confirm your identity to continue.
          {isRemoval && " Then verify again to remove this credential."}
        </p>
      )}
      {step.stage === "edit" && (
        <KeyFieldsForm operation={operation} choice={choice} draft={step.draft} />
      )}
      {needsFactor && <FactorCodeField required />}
      <AccountProblem message={action.error} />
      <button type="submit" className="primary" disabled={action.busy}>
        {action.pending ? "Please Wait…" : step.stage === "edit" ? title : "Continue"}
      </button>
      {needsFactor && canUseKey && (
        <button type="submit" name="proof" value="key" formNoValidate disabled={action.busy}>
          Verify With Security Key
        </button>
      )}
      <button type="button" disabled={action.pending} onClick={close}>
        Cancel
      </button>
    </form>
  );
}

function KeyFieldsForm({
  operation,
  choice,
  draft,
}: {
  operation: Operation;
  choice: boolean;
  draft?: KeyFields;
}) {
  return (
    <>
      {operation.kind === "remove" ? (
        <p>
          Remove “{operation.key.label}” from this account? Removing your last second factor also
          deletes your recovery codes.
        </p>
      ) : (
        <AccountField
          label="Name"
          name="label"
          defaultValue={draft?.label ?? (operation.kind === "rename" ? operation.key.label : "")}
          maxLength={64}
          required
        />
      )}
      {operation.kind !== "rename" && (
        <FactorImpact choice={choice} selection={draft?.accessTokens} />
      )}
    </>
  );
}

function KeySettings({
  account,
  list,
  choice,
  signIn,
  reload,
}: {
  account: Authenticated;
  list: KeyList;
  choice: boolean;
  signIn: boolean;
  reload: () => void;
}) {
  const [operation, setOperation] = useState<Operation>();
  const [notice, setNotice] = useState("");
  const supported = supportsSecurityKeys();
  if (list.state === "unavailable") return null;
  const canManage = list.state === "ready" && !list.refreshing && !operation;

  function choose(next: Operation) {
    setNotice("");
    setOperation(next);
  }

  return (
    <>
      {list.state === "loading" && <p role="status">Loading security keys…</p>}
      {list.state === "ready" && list.refreshing && <p role="status">Refreshing security keys…</p>}
      {list.state === "failed" && (
        <div className="account-stack address-form">
          <AccountProblem message="Could not load this account’s security keys and passkeys." />
          <button type="button" onClick={reload}>
            Retry Security Keys
          </button>
        </div>
      )}
      {list.state === "ready" && (
        <>
          <div className="setting">
            <span>
              Security Keys
              <small>
                {supported
                  ? "Verify an additional sign-in step."
                  : "Use a browser with WebAuthn support to add a credential."}
              </small>
            </span>
            {supported && canManage && (
              <button type="button" onClick={() => choose({ kind: "add", signIn: false })}>
                Add Security Key
              </button>
            )}
          </div>
          {signIn && (
            <div className="setting">
              <span>
                Passkeys
                <small>Sign in with a passkey saved to your device or password manager.</small>
              </span>
              {supported && canManage && (
                <button type="button" onClick={() => choose({ kind: "add", signIn: true })}>
                  Add Passkey
                </button>
              )}
            </div>
          )}
          {list.keys.length === 0 && (
            <p>
              {signIn ? "No security keys or passkeys registered." : "No security keys registered."}
            </p>
          )}
          <ul aria-label="Registered Security Keys And Passkeys">
            {list.keys.map((key) => (
              <li className="setting" key={key.id}>
                <span>
                  {key.label}
                  <small>
                    {key.signIn && signIn ? "Sign-In Passkey" : "Sign-In Second Factor"}
                  </small>
                </span>
                {canManage && (
                  <div>
                    <button
                      type="button"
                      aria-label={`Rename ${key.label}`}
                      onClick={() => choose({ kind: "rename", key })}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      aria-label={`Remove ${key.label}`}
                      onClick={() => choose({ kind: "remove", key })}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {operation && (
            <KeyForm
              account={account}
              operation={operation}
              choice={choice}
              canUseKey={supported && list.keys.length > 0}
              close={() => setOperation(undefined)}
              saved={(message) => {
                setNotice(message);
                setOperation(undefined);
                reload();
              }}
            />
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  );
}

function SecuritySettings({
  account,
  signIn,
  choice,
}: {
  account: Authenticated;
  signIn: boolean;
  choice: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const list = useKeyList(account, revision, signIn);
  return (
    <>
      <AccountMfa
        account={account}
        choice={choice}
        revision={revision}
        canUseKey={list.state === "ready" && list.keys.length > 0 && supportsSecurityKeys()}
      />
      <KeySettings
        account={account}
        list={list}
        choice={choice}
        signIn={signIn}
        reload={() => setRevision((previous) => previous + 1)}
      />
    </>
  );
}

export default function AccountSecurity({ account }: { account: Authenticated }) {
  const { setup, error, retry } = useAccountSetup();
  if (error) {
    return (
      <div className="account-stack address-form">
        <AccountProblem message={error} />
        <button type="button" onClick={retry}>
          Retry Security Settings
        </button>
      </div>
    );
  }
  if (!setup?.trusted) return null;
  return (
    <SecuritySettings
      account={account}
      choice={setup.accessTokenChoice}
      signIn={setup.methods.includes("passkey")}
    />
  );
}
