import {
  authRoutes,
  factorRemovalRequestSchema,
  type MfaSummaryResponse,
  mfaCodeRequestSchema,
  recoveryCodesBodySchema,
  type TotpSetupResponse,
  totpBeginRequestSchema,
  totpConfirmRequestSchema,
  totpSetupBodySchema,
  userBodySchema,
} from "@rsauth/contracts";
import type { Account } from "@web/auth/AccountGate";
import { AccountError, checkAccountResponse } from "@web/auth/client";
import {
  AccountField,
  AccountProblem,
  useAccountAction,
  useAccountSetup,
} from "@web/auth/controls";
import { exportFile } from "@web/habits/preferences";
import { useEffect, useState } from "react";

type FactorAction = "remove" | "generate" | "clear";
type Step =
  | { page: "password"; resume?: TotpSetupResponse }
  | { page: "enroll"; setup: TotpSetupResponse }
  | { page: "factor"; operation: FactorAction; stepUp?: boolean }
  | { page: "codes"; values: string[] };

const actionLabels: Record<FactorAction, string> = {
  remove: "Remove Authenticator",
  generate: "Generate Recovery Codes",
  clear: "Delete Recovery Codes",
};

function FactorImpact({ choice }: { choice: boolean }) {
  return (
    <>
      <p>This change signs out your other sessions.</p>
      {choice ? (
        <label>
          Existing AI And Service Connections
          <select name="accessTokens" defaultValue="end">
            <option value="end">Disconnect</option>
            <option value="keep">Keep Connected</option>
          </select>
        </label>
      ) : (
        <p>This also disconnects any AI or other apps authorized with an access token.</p>
      )}
    </>
  );
}

function RecoveryCodes({ codes, done }: { codes: string[]; done: () => void }) {
  return (
    <div className="account-stack address-form">
      <p>
        Save these codes now. Each code signs you in once if you lose access to your authenticator.
        Habits only shows them here.
      </p>
      <ul aria-label="New Sign-In Recovery Codes">
        {codes.map((code) => (
          <li key={code}>
            <code>{code}</code>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={() =>
          exportFile(
            "habits-sign-in-recovery-codes.txt",
            `Habits sign-in recovery codes for ${location.host}\n\n${codes.join("\n")}\n`,
            "text/plain"
          )
        }
      >
        Download Recovery Codes
      </button>
      <button type="button" className="primary" onClick={done}>
        Done
      </button>
    </div>
  );
}

type FormStep = Exclude<Step, { page: "codes" }>;
type FactorStep = Extract<FormStep, { page: "factor" }>;
type Authenticated = NonNullable<Account>;
type Transition = { next?: Step; notice?: string; refresh?: boolean };

async function request(
  account: Authenticated,
  route: string,
  method: "POST" | "DELETE",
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

async function beginAuthenticator(
  account: Authenticated,
  password: string,
  step: Extract<FormStep, { page: "password" }>,
  signal: AbortSignal
): Promise<Transition> {
  await account.confirmPassword(password, signal);
  if (step.resume) return { next: { page: "enroll", setup: step.resume } };
  const response = await request(
    account,
    authRoutes.totpBegin,
    "POST",
    totpBeginRequestSchema.parse({}),
    signal
  );
  const { data } = totpSetupBodySchema.parse(await response.json());
  return { next: { page: "enroll", setup: data } };
}

async function finishAuthenticator(
  account: Authenticated,
  step: Extract<FormStep, { page: "enroll" }>,
  fields: FormData,
  signal: AbortSignal
): Promise<Transition> {
  const body = totpConfirmRequestSchema.parse({
    code: fields.get("code"),
    accessTokens: fields.get("accessTokens") ?? undefined,
  });
  try {
    await request(account, authRoutes.totpConfirm, "POST", body, signal);
  } catch (error) {
    if (!(error instanceof AccountError) || error.code !== "REAUTH_REQUIRED") throw error;
    return { next: { page: "password", resume: step.setup } };
  }
  return {
    next: { page: "factor", operation: "generate" },
    notice: "Authenticator added. Save recovery codes in case you lose access to it.",
    refresh: true,
  };
}

async function performFactor(
  account: Authenticated,
  operation: FactorAction,
  fields: FormData,
  signal: AbortSignal
): Promise<Transition> {
  const code = fields.get("code");
  const proof = mfaCodeRequestSchema.parse({ code });
  switch (operation) {
    case "generate": {
      const response = await request(account, authRoutes.recoveryCodes, "POST", proof, signal);
      const { data } = recoveryCodesBodySchema.parse(await response.json());
      return { next: { page: "codes", values: data.codes }, refresh: true };
    }
    case "clear":
      await request(account, authRoutes.recoveryCodes, "DELETE", proof, signal);
      return { notice: "Recovery codes deleted.", refresh: true };
    case "remove": {
      const body = factorRemovalRequestSchema.parse({
        code,
        accessTokens: fields.get("accessTokens") ?? undefined,
      });
      await request(account, authRoutes.totp, "DELETE", body, signal);
      return { notice: "Authenticator removed.", refresh: true };
    }
  }
}

async function submitFactor(
  account: Authenticated,
  step: FactorStep,
  fields: FormData,
  signal: AbortSignal
): Promise<Transition> {
  if (step.stepUp) {
    const body = mfaCodeRequestSchema.parse({ code: fields.get("code") });
    await request(account, authRoutes.mfaStepUp, "POST", body, signal);
    return { next: { ...step, stepUp: false } };
  }
  try {
    return await performFactor(account, step.operation, fields, signal);
  } catch (error) {
    if (!(error instanceof AccountError) || error.code !== "STEP_UP_REQUIRED") throw error;
    return { next: { ...step, stepUp: true } };
  }
}

function useMfaProfile(account: Authenticated) {
  const [revision, setRevision] = useState(0);
  const [profile, setProfile] = useState<{
    revision: number;
    summary?: MfaSummaryResponse;
    error?: boolean;
  }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const response = await account.request(`/api${authRoutes.me}`, { signal });
      await checkAccountResponse(response);
      const { data } = userBodySchema.parse(await response.json());
      if (data.id !== account.id) throw new Error("The account changed.");
      if (!signal.aborted) setProfile({ revision, summary: data.mfa });
    }
    void load().catch(() => {
      if (!signal.aborted) setProfile((last) => ({ ...last, revision, error: true }));
    });
    return () => controller.abort();
  }, [account, revision]);
  return {
    summary: profile?.summary,
    error: profile?.error,
    loading: profile?.revision !== revision,
    refresh: () => setRevision((current) => current + 1),
  };
}

function FactorRows({
  summary,
  manage,
  select,
}: {
  summary: MfaSummaryResponse;
  manage: boolean;
  select: (next: Step) => void;
}) {
  const authenticator = summary.factors.includes("totp");
  const recoveryCount = summary.recoveryCodes;
  return (
    <>
      <div className="setting">
        <span>
          Authenticator App
          <small>{authenticator ? "On" : "Off"}</small>
        </span>
        {manage && (!summary.required || !authenticator) && (
          <button
            type="button"
            onClick={() =>
              select(authenticator ? { page: "factor", operation: "remove" } : { page: "password" })
            }
          >
            {authenticator ? actionLabels.remove : "Set Up Authenticator"}
          </button>
        )}
      </div>
      {authenticator && (
        <div className="setting">
          <span>
            Sign-In Recovery Codes
            <small>{recoveryCount === 1 ? "1 unused code" : `${recoveryCount} unused codes`}</small>
          </span>
          {manage && (
            <div>
              <button
                type="button"
                onClick={() => select({ page: "factor", operation: "generate" })}
              >
                {recoveryCount ? "Replace Codes" : "Generate Codes"}
              </button>
              {recoveryCount > 0 && (
                <button
                  type="button"
                  onClick={() => select({ page: "factor", operation: "clear" })}
                >
                  Delete Codes
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function FactorFields({
  step,
  choice,
  hasCodes,
}: {
  step: FormStep;
  choice: boolean;
  hasCodes: boolean;
}) {
  switch (step.page) {
    case "password":
      return (
        <AccountField
          label="Current Password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      );
    case "enroll":
      return (
        <>
          <p>Add a time-based account in your authenticator app using this setup key.</p>
          <output aria-label="Authenticator Setup Key">
            <code>{step.setup.secret}</code>
          </output>
          <AccountField
            label="Authenticator Code"
            name="code"
            autoComplete="one-time-code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            maxLength={6}
            required
          />
          <FactorImpact choice={choice} />
        </>
      );
    case "factor":
      return (
        <>
          {step.stepUp && <p>Confirm your identity first. Then enter a new code to finish.</p>}
          {!step.stepUp && (
            <FactorOperationInfo operation={step.operation} choice={choice} hasCodes={hasCodes} />
          )}
          <AccountField
            label="Authenticator or Recovery Code"
            name="code"
            autoComplete="one-time-code"
            maxLength={32}
            required
          />
        </>
      );
  }
}

function FactorOperationInfo({
  operation,
  choice,
  hasCodes,
}: {
  operation: FactorAction;
  choice: boolean;
  hasCodes: boolean;
}) {
  if (operation === "remove") {
    return (
      <>
        <p>Removing the authenticator also deletes its sign-in recovery codes.</p>
        <FactorImpact choice={choice} />
      </>
    );
  }
  if (operation === "generate" && hasCodes) {
    return <p>Generating new codes replaces every existing sign-in recovery code.</p>;
  }
  if (operation === "clear") {
    return <p>Deleting your recovery codes leaves the authenticator as your second step.</p>;
  }
}

function submitLabel(step: FormStep) {
  if (step.page === "enroll") return "Confirm Authenticator";
  if (step.page === "factor" && !step.stepUp) return actionLabels[step.operation];
  return "Continue";
}

function MfaForm({
  step,
  choice,
  hasCodes,
  cancel,
  submit,
}: {
  step: FormStep;
  choice: boolean;
  hasCodes: boolean;
  cancel: () => void;
  submit: (fields: FormData, signal: AbortSignal) => Promise<void>;
}) {
  const action = useAccountAction();
  return (
    <form
      className="account-stack address-form"
      method="post"
      aria-busy={action.pending}
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const field = event.currentTarget.elements.namedItem(
          step.page === "password" ? "password" : "code"
        );
        if (field instanceof HTMLInputElement) field.value = "";
        void action.run((signal) => submit(fields, signal));
      }}
    >
      <FactorFields step={step} choice={choice} hasCodes={hasCodes} />
      <AccountProblem message={action.error} />
      <button type="submit" className="primary" disabled={action.busy}>
        {action.pending ? "Please Wait…" : submitLabel(step)}
      </button>
      <button type="button" disabled={action.pending} onClick={cancel}>
        Cancel
      </button>
    </form>
  );
}

function formKey(step: FormStep) {
  return step.page === "factor" && step.stepUp ? "step-up" : step.page;
}

async function submitStage(
  account: Authenticated,
  step: FormStep,
  fields: FormData,
  signal: AbortSignal
) {
  switch (step.page) {
    case "password":
      return beginAuthenticator(account, String(fields.get("password")), step, signal);
    case "enroll":
      return finishAuthenticator(account, step, fields, signal);
    case "factor":
      return submitFactor(account, step, fields, signal);
  }
}

function MfaSettings({
  account,
  summary,
  choice,
  loading,
  refresh,
}: {
  account: Authenticated;
  summary: MfaSummaryResponse;
  choice: boolean;
  loading: boolean;
  refresh: () => void;
}) {
  const [step, setStep] = useState<Step>();
  const [notice, setNotice] = useState("");
  function select(next?: Step) {
    setNotice("");
    setStep(next);
  }
  if (step?.page === "codes") {
    return <RecoveryCodes codes={step.values} done={() => select()} />;
  }
  return (
    <>
      <FactorRows summary={summary} manage={!loading && !step} select={select} />
      {notice && <p role="status">{notice}</p>}
      {step && (
        <MfaForm
          key={formKey(step)}
          step={step}
          choice={choice}
          hasCodes={summary.recoveryCodes > 0}
          cancel={() => select()}
          submit={async (fields, signal) => {
            const change = await submitStage(account, step, fields, signal);
            if (signal.aborted) return;
            setStep(change.next);
            if (change.notice !== undefined) setNotice(change.notice);
            if (change.refresh) refresh();
          }}
        />
      )}
    </>
  );
}

export default function AccountMfa({ account }: { account: Authenticated }) {
  const { summary, error, loading, refresh } = useMfaProfile(account);
  const { setup, error: setupError, retry: retrySetup } = useAccountSetup(Boolean(summary));
  return (
    <>
      {(setupError || error) && (
        <div className="address-form account-stack">
          <AccountProblem message={setupError ?? "Could not load sign-in security settings."} />
          <button type="button" onClick={setupError ? retrySetup : refresh}>
            Retry Security Settings
          </button>
        </div>
      )}
      {summary && setup?.trusted && (
        <MfaSettings
          account={account}
          summary={summary}
          choice={setup.accessTokenChoice}
          loading={loading || Boolean(error)}
          refresh={refresh}
        />
      )}
    </>
  );
}
