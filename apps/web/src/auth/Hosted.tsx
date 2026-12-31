import { errorResponseSchema, type UserResponse } from "@rsauth/contracts";
import type { Account, AccountProps } from "@web/auth/AccountGate";
import { Authorize } from "@web/auth/Authorize";
import {
  AccountError,
  changePassword,
  confirm,
  confirmAddress,
  confirmCurrentPassword,
  current,
  needsAuthenticatorEnrollment,
  removeAddress,
  request,
  type Session,
  signIn,
  signInPasskey,
  signOut,
  type Verify,
  verifyAddress,
} from "@web/auth/client";
import {
  AccountCard,
  AccountLoading,
  AccountProblem,
  useAccountAction,
  useAccountSetup,
} from "@web/auth/controls";
import { EmailSignIn } from "@web/auth/Email";
import { accountPath, forgetLanding, readLanding, useLandingRevision } from "@web/auth/paths";
import { RecoveryHelp, RecoveryPage } from "@web/auth/Recovery";
import { useSecondFactor } from "@web/auth/Verify";
import { supportsSecurityKeys } from "@web/auth/webauthn";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { type SubmitEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import "@web/assets/styles/auth.css";
import { DefaultLoading } from "@web/components/Suspense/DefaultLoading";

const sessionKey = "habits.session";
type RestoredSession = { token: string; username: string; accountId?: string };
function wipe(keys: Uint8Array[]) {
  for (const key of keys) key.fill(0);
  keys.length = 0;
}

async function forget(accountId: string) {
  const { forgetKept } = await import("@rsauth/vault/kept");
  await forgetKept(location.origin, accountId);
}

async function restoreSession(signal: AbortSignal) {
  const raw = sessionStorage.getItem(sessionKey);
  if (!raw) return;
  const session: RestoredSession = JSON.parse(raw);
  const user = await current(session.token, signal);
  if (signal.aborted) return;
  const accountId = session.accountId ?? user?.id;
  if (user && user.id === accountId && !user.pending && !user.disabled) {
    if (!needsAuthenticatorEnrollment(user)) return { session, user };
    await signOut(session.token).catch(() => undefined);
  }
  sessionStorage.removeItem(sessionKey);
  if (accountId) await forget(accountId);
}

// A signed-in tab holds a shared lock until it signs out or closes. Serialize the
// check and acquisition so another startup cannot clear a key while we open it.
async function prepareSession(accountId: string, lifetime: AbortSignal, restored: boolean) {
  const lock = `${sessionKey}:${accountId}`;
  if (!navigator.locks) {
    if (!restored) await forget(accountId);
    return;
  }
  await navigator.locks.request(`${lock}:start`, async () => {
    if (!restored) {
      await navigator.locks.request(lock, { ifAvailable: true }, (alone) =>
        alone ? forget(accountId) : undefined
      );
    }
    await new Promise<void>((ready, reject) => {
      navigator.locks
        .request(lock, { mode: "shared" }, () => {
          ready();
          return new Promise<void>((release) => {
            lifetime.addEventListener("abort", () => release(), { once: true });
          });
        })
        .catch(reject);
    });
  });
}

type Screen =
  | { page: "loading" | "insecure" | "unavailable" | "leaving" }
  | { page: "retry"; retry: () => void; message: string }
  | { page: "form"; message?: string }
  | {
      page: "active";
      account: NonNullable<Account>;
      verify: (signal: AbortSignal) => void;
      dispose: () => void;
    };

function signInError(failure: unknown) {
  return failure instanceof AccountError
    ? failure
    : new AccountError("Could not sign in. Check your connection and try again.");
}

function Credentials({
  setup,
  verify,
  message,
  open,
  refresh,
}: {
  setup: boolean;
  verify: Verify;
  message?: string;
  open: (session: Session, username: string, signal: AbortSignal) => Promise<void>;
  refresh: () => void;
}) {
  const attempt = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => attempt.current?.abort(), []);
  const [error, setError] = useState(message);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!wait) return;
    const timer = window.setTimeout(() => setWait(0), wait * 1000);
    return () => window.clearTimeout(timer);
  }, [wait]);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (attempt.current || wait) return;
    const controller = new AbortController();
    attempt.current = controller;
    const { signal } = controller;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    setShow(false);
    try {
      const session = await signIn(fields, setup, (challenge) => verify(challenge, signal), signal);
      try {
        await open(session, String(fields.get("username")), signal);
      } catch {
        wipe(session.exportKeys);
        await signOut(session.token).catch(() => undefined);
        throw new AccountError("Could not prepare this browser. Check site storage and try again.");
      }
    } catch (failure) {
      attempt.current = null;
      if (signal.aborted) return;
      const issue = signInError(failure);
      if (issue.code === "REGISTRATION_CLOSED") return refresh();
      setWait(issue.wait ?? 0);
      setError(issue.message);
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit}>
      {setup && <p>Use your server’s setup token to create the first administrator.</p>}
      <label>
        Username
        <input
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={32}
          readOnly={busy}
        />
      </label>
      {setup && (
        <>
          <label>
            Display Name
            <input name="displayName" autoComplete="name" required maxLength={80} readOnly={busy} />
          </label>
          <label>
            Setup Token
            <input type="password" name="setupToken" autoComplete="off" required readOnly={busy} />
          </label>
        </>
      )}
      <div>
        <label htmlFor="password">Password</label>
        <div className="password-field">
          <input
            type={show ? "text" : "password"}
            name="password"
            id="password"
            autoComplete={setup ? "new-password" : "current-password"}
            autoCapitalize="none"
            spellCheck={false}
            required
            maxLength={256}
            readOnly={busy}
            aria-describedby={setup ? "password-hint" : undefined}
          />
          <button
            type="button"
            aria-controls="password"
            aria-label={show ? "Hide Password" : "Show Password"}
            onClick={() => setShow(!show)}
            disabled={busy}
          >
            {show ? "Hide" : "Show"}
          </button>
        </div>
        {setup && <small id="password-hint">Use at least 12 characters.</small>}
      </div>
      {error && (
        <div role="alert" className="error-banner">
          {error}
        </div>
      )}
      <button type="submit" className="primary" disabled={busy || wait > 0}>
        {busy ? "Please Wait…" : setup ? "Create Administrator" : "Sign In"}
      </button>
    </form>
  );
}

/** A request can need fresh proof while the session itself still works. */
async function keepsSession(response: Response, path: string) {
  const error = errorResponseSchema.safeParse(
    await response
      .clone()
      .json()
      .catch(() => null)
  );
  const code = error.data?.code;
  return (
    code === "REAUTH_REQUIRED" ||
    code === "STEP_UP_REQUIRED" ||
    code === "MFA_ENROLLMENT_REQUIRED" ||
    (path.startsWith("/api/auth/mfa/") && code === "INVALID_CODE")
  );
}

function activePage(account: NonNullable<Account>, children: AccountProps["children"]) {
  return location.pathname === "/authorize" ? <Authorize account={account} /> : children(account);
}

async function revoked(id: string) {
  const raw = sessionStorage.getItem(sessionKey);
  if (raw && JSON.parse(raw).accountId === id) sessionStorage.removeItem(sessionKey);
  await forget(id);
}

export default function Hosted(props: AccountProps) {
  const { pathname } = useLocation();
  const revision = useLandingRevision();
  useLayoutEffect(() => {
    if (!readLanding(pathname) || !window.isSecureContext) forgetLanding();
  }, [pathname]);
  if (
    window.isSecureContext &&
    (pathname === accountPath.recover || pathname === accountPath.enroll)
  ) {
    return (
      <RecoveryPage
        key={pathname + revision}
        administrator={pathname === accountPath.enroll}
        revoked={revoked}
      />
    );
  }
  return <SessionGate key={revision} {...props} />;
}

function SessionGate({ children }: AccountProps) {
  const { verify, dialog } = useSecondFactor();
  const opening = useRef<AbortController | null>(null);
  const [knownAccount, setKnownAccount] = useState(false);
  const [screen, setScreen] = useState<Screen>({
    page: window.isSecureContext ? "loading" : "insecure",
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: open captures stable setters for this session.
  useEffect(() => {
    if (screen.page !== "loading") return;
    const controller = new AbortController();
    const { signal } = controller;
    async function resume() {
      const restored = await restoreSession(signal);
      if (signal.aborted) return;
      if (!restored) {
        setScreen({ page: "form" });
        return;
      }
      forgetLanding();
      const { session, user } = restored;
      await open({ user, token: session.token, exportKeys: [] }, session.username, signal, true);
    }
    void resume().catch(() => {
      if (!signal.aborted) setScreen({ page: "unavailable" });
    });
    return () => controller.abort();
  }, [screen]);

  useLayoutEffect(() => {
    if (screen.page !== "active") return;
    const { verify } = screen;
    let check: AbortController | undefined;
    function resume() {
      check?.abort();
      if (document.visibilityState === "visible") {
        check = new AbortController();
        verify(check.signal);
      }
    }
    document.addEventListener("visibilitychange", resume);
    return () => {
      check?.abort();
      screen.dispose();
      document.removeEventListener("visibilitychange", resume);
    };
  }, [screen]);

  async function open(
    {
      user,
      exportKeys,
      token: initial,
    }: { user: UserResponse; token: string; exportKeys: Uint8Array[] },
    typedUsername: string,
    signal: AbortSignal,
    restoring = false
  ) {
    let token = initial;
    const storeSession = () =>
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({ token, username: typedUsername, accountId: user.id })
      );
    const lifetime = new AbortController();
    if (opening.current) throw new AccountError("Another sign-in is already opening in this tab.");
    opening.current = lifetime;
    lifetime.signal.addEventListener(
      "abort",
      () => {
        if (opening.current === lifetime) opening.current = null;
      },
      { once: true }
    );
    // The last signed-in tab might have closed while this form was open.
    try {
      signal.throwIfAborted();
      await prepareSession(user.id, lifetime.signal, restoring);
      signal.throwIfAborted();
      storeSession();
    } catch (error) {
      lifetime.abort();
      throw error;
    }
    function dispose() {
      lifetime.abort();
      wipe(exportKeys);
    }
    function stop(): boolean {
      if (lifetime.signal.aborted) return false;
      dispose();
      sessionStorage.removeItem(sessionKey);
      return true;
    }
    function expire() {
      if (!stop()) return;
      void forget(user.id).catch(() => undefined);
      setScreen({
        page: "form",
        message: "Could not verify your session. Please sign in again.",
      });
    }
    function end() {
      if (!stop()) return;
      setScreen({ page: "form", message: "This browser was signed out." });
      void signOut(token).catch(() => undefined);
    }
    async function finishLeaving(clearLocal: boolean, revoke: boolean) {
      setScreen({ page: "leaving" });
      const [local, server] = await Promise.allSettled([
        clearLocal ? forget(user.id) : undefined,
        revoke ? signOut(token) : undefined,
      ]);
      const localFailure = local.status === "rejected";
      const serverFailure = server.status === "rejected";
      setScreen(
        localFailure || serverFailure
          ? {
              page: "retry",
              retry: () => finishLeaving(localFailure, serverFailure),
              message: localFailure
                ? "This browser may still hold your encryption key. Retry to remove it."
                : "Could not confirm sign-out. Check your connection and try again.",
            }
          : { page: "form" }
      );
    }
    async function leave() {
      if (stop()) await finishLeaving(true, true);
    }
    setKnownAccount(true);
    setScreen({
      page: "active",
      dispose,
      async verify(signal) {
        const requestedToken = token;
        try {
          const profile = await current(requestedToken, signal);
          if (signal.aborted || requestedToken !== token) return;
          if (
            profile?.id !== user.id ||
            profile.disabled ||
            profile.pending ||
            needsAuthenticatorEnrollment(profile)
          )
            expire();
        } catch {
          // A device waking up is often offline for a moment. The next request checks again.
        }
      },
      account: {
        id: user.id,
        displayName: user.displayName,
        username: user.username,
        typedUsername,
        signOut: leave,
        end,
        exportKeys,
        get email() {
          return user.email;
        },
        verifyAddress: (email, confirmation, signal) =>
          verifyAddress(token, user.username, email, confirmation, signal),
        confirmAddress: async (code, signal) => {
          const updated = await confirmAddress(token, code, signal);
          user.email = updated.email;
          return updated.email;
        },
        removeAddress: async (confirmation, signal) => {
          const updated = await removeAddress(
            token,
            user.username,
            confirmation,
            AbortSignal.any([lifetime.signal, signal])
          );
          user.email = updated.email;
        },
        async confirm(password) {
          const next = await confirm(user.username, user.id, password, (challenge) =>
            verify(challenge, lifetime.signal)
          );
          if (lifetime.signal.aborted) {
            wipe(next.exportKeys);
            return signOut(next.token);
          }
          const old = token;
          token = next.token;
          storeSession();
          wipe(exportKeys);
          exportKeys.push(...next.exportKeys);
          // It ends by itself if this fails.
          await signOut(old).catch(() => undefined);
        },
        confirmPassword: (password, signal) =>
          confirmCurrentPassword(
            token,
            user.username,
            password,
            AbortSignal.any([lifetime.signal, signal])
          ),
        async changePassword(currentPassword, nextPassword, factor, signal) {
          const key = await changePassword(
            token,
            user.username,
            currentPassword,
            nextPassword,
            factor,
            AbortSignal.any([lifetime.signal, signal])
          );
          if (lifetime.signal.aborted) {
            key.fill(0);
            return;
          }
          wipe(exportKeys);
          exportKeys.push(key);
        },
        async request(path, init) {
          const requestedToken = token;
          const signal = init?.signal
            ? AbortSignal.any([lifetime.signal, init.signal])
            : lifetime.signal;
          const response = await request(path, { ...init, signal }, requestedToken);
          if (
            response.status === 401 &&
            !(await keepsSession(response, path)) &&
            requestedToken === token
          )
            expire();
          return response;
        },
      },
    });
  }

  if (screen.page === "active")
    return (
      <>
        {activePage(screen.account, children)}
        {dialog}
      </>
    );
  if (screen.page === "form")
    return (
      <>
        <SignIn
          knownAccount={knownAccount}
          verify={verify}
          message={screen.message}
          open={open}
          refresh={refresh}
        />
        {dialog}
      </>
    );
  const leaving = screen.page === "leaving" || screen.page === "retry";
  const title = leaving ? "Sign Out" : "Sign In";
  function refresh() {
    setScreen({ page: "loading" });
  }
  if (screen.page === "loading" || screen.page === "leaving") {
    return (
      <>
        <PageTitle page={title} />
        <DefaultLoading label={leaving ? "Signing Out" : undefined} />
      </>
    );
  }
  return (
    <AccountCard title={title}>
      {screen.page === "insecure" && (
        <p role="alert">Open Habits over HTTPS or on localhost to sign in securely.</p>
      )}
      {screen.page === "unavailable" && (
        <>
          <p role="alert">Could not check account setup. Please try again.</p>
          <button type="button" className="primary" onClick={refresh}>
            Try Again
          </button>
        </>
      )}
      {screen.page === "retry" && (
        <>
          <p role="alert">{screen.message}</p>
          <button type="button" className="primary" onClick={screen.retry}>
            Retry Sign Out
          </button>
        </>
      )}
    </AccountCard>
  );
}

function SignIn({
  knownAccount,
  verify,
  message,
  open,
  refresh,
}: Omit<Parameters<typeof Credentials>[0], "setup"> & { knownAccount: boolean }) {
  const navigate = useNavigate();
  const { setup, error, retry } = useAccountSetup();
  useLayoutEffect(() => {
    if (setup?.needsSetup) forgetLanding();
  }, [setup]);
  if (!setup) {
    // A signed-out tab can return to password sign-in while it cannot reach the server.
    if (error && knownAccount && location.pathname !== accountPath.email) {
      return (
        <AccountCard title="Sign In">
          <Credentials
            setup={false}
            verify={verify}
            message={message}
            open={open}
            refresh={retry}
          />
        </AccountCard>
      );
    }
    return <AccountLoading error={error} retry={retry} />;
  }
  if (location.pathname === accountPath.email && !setup.needsSetup) {
    return (
      <EmailSignIn
        enabled={setup.methods.includes("email")}
        trusted={setup.trusted}
        captchaRequired={setup.emailCaptcha}
        verify={verify}
        open={async (session, signal) => {
          await open(session, session.user.username, signal);
          forgetLanding();
          await navigate(accountPath.signIn, { replace: true });
        }}
      />
    );
  }
  return (
    <AccountCard title={setup.needsSetup ? "Set Up Habits" : "Sign In"}>
      {setup.methods.includes("password") && (
        <Credentials
          setup={setup.needsSetup}
          verify={verify}
          message={message}
          open={open}
          refresh={refresh}
        />
      )}
      {!setup.needsSetup && (
        <>
          {setup.trusted && setup.methods.includes("passkey") && supportsSecurityKeys() && (
            <PasskeySignIn open={open} />
          )}
          {setup.passwordRecovery && (
            <Link className="text-link" to={accountPath.recover}>
              Forgot password?
            </Link>
          )}
          {setup.methods.includes("email") && (
            <Link className="preview-button" to={accountPath.email}>
              Sign In by Email
            </Link>
          )}
          <details>
            <summary>Having Trouble Signing In?</summary>
            <RecoveryHelp setup={setup} />
          </details>
        </>
      )}
    </AccountCard>
  );
}

function PasskeySignIn({ open }: Pick<Parameters<typeof Credentials>[0], "open">) {
  const action = useAccountAction();
  const signIn = () =>
    void action.run(async (signal) => {
      const session = await signInPasskey(signal);
      try {
        await open(session, session.user.username, signal);
      } catch (error) {
        await signOut(session.token).catch(() => undefined);
        throw error;
      }
    });

  return (
    <>
      <button className="preview-button" type="button" disabled={action.busy} onClick={signIn}>
        Sign In With a Passkey
      </button>
      <AccountProblem message={action.error} />
    </>
  );
}
