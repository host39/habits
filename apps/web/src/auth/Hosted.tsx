import { errorResponseSchema, type UserResponse } from "@rsauth/contracts";
import logo from "@web/assets/images/habits-icon.svg";
import type { Account, AccountProps } from "@web/auth/AccountGate";
import { Authorize } from "@web/auth/Authorize";
import {
  AccountError,
  confirm,
  current,
  needsSetup,
  request,
  type Session,
  signIn,
  signOut,
} from "@web/auth/client";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { type SubmitEvent, useEffect, useState } from "react";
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
  if (user && user.id === accountId && !user.pending && !user.disabled) return { session, user };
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
  | { page: "form"; setup: boolean; message?: string }
  | {
      page: "active";
      account: NonNullable<Account>;
      verify: (signal: AbortSignal) => void;
      dispose: () => void;
    };

function Credentials({
  setup,
  message,
  open,
  refresh,
}: {
  setup: boolean;
  message?: string;
  open: (session: Session, username: string) => Promise<void>;
  refresh: () => void;
}) {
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
    if (busy || wait) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError(undefined);
    setShow(false);
    try {
      const session = await signIn(fields, setup);
      try {
        await open(session, String(fields.get("username")));
      } catch {
        wipe(session.exportKeys);
        await signOut(session.token).catch(() => undefined);
        throw new AccountError("Could not prepare this browser. Check site storage and try again.");
      }
    } catch (failure) {
      const issue =
        failure instanceof AccountError
          ? failure
          : new AccountError("Could not sign in. Check your connection and try again.");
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

/** The server asks for a newer sign-in, and the session itself still works. */
async function onlyOld(response: Response) {
  const error = errorResponseSchema.safeParse(
    await response
      .clone()
      .json()
      .catch(() => null)
  );
  return error.data?.code === "REAUTH_REQUIRED";
}

function activePage(account: NonNullable<Account>, children: AccountProps["children"]) {
  return location.pathname === "/authorize" ? <Authorize account={account} /> : children(account);
}

export default function Hosted({ children }: AccountProps) {
  const [screen, setScreen] = useState<Screen>({
    page: window.isSecureContext ? "loading" : "insecure",
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: open only closes over the state setter.
  useEffect(() => {
    if (screen.page !== "loading") return;
    const controller = new AbortController();
    const { signal } = controller;
    async function resume() {
      const restored = await restoreSession(signal);
      if (signal.aborted) return;
      if (restored) {
        const { session, user } = restored;
        await open({ user, token: session.token, exportKeys: [] }, session.username, signal);
        return;
      }
      const setup = await needsSetup(signal);
      if (!signal.aborted) setScreen({ page: "form", setup });
    }
    void resume().catch(() => {
      if (!signal.aborted) setScreen({ page: "unavailable" });
    });
    return () => controller.abort();
  }, [screen]);

  useEffect(() => {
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
    restoring?: AbortSignal
  ) {
    let token = initial;
    const storeSession = () =>
      sessionStorage.setItem(
        sessionKey,
        JSON.stringify({ token, username: typedUsername, accountId: user.id })
      );
    const lifetime = new AbortController();
    // The last signed-in tab might have closed while this form was open.
    try {
      await prepareSession(user.id, lifetime.signal, Boolean(restoring));
      if (restoring?.aborted) return lifetime.abort();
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
        setup: false,
        message: "Could not verify your session. Please sign in again.",
      });
    }
    function end() {
      if (!stop()) return;
      setScreen({ page: "form", setup: false, message: "This browser was signed out." });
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
          : { page: "form", setup: false }
      );
    }
    async function leave() {
      if (stop()) await finishLeaving(true, true);
    }
    setScreen({
      page: "active",
      dispose,
      async verify(signal) {
        const requestedToken = token;
        try {
          const profile = await current(requestedToken, signal);
          if (signal.aborted || requestedToken !== token) return;
          if (profile?.id !== user.id || profile.disabled || profile.pending) expire();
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
        async confirm(password) {
          const next = await confirm(user.username, user.id, password);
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
        async request(path, init) {
          const requestedToken = token;
          const signal = init?.signal
            ? AbortSignal.any([lifetime.signal, init.signal])
            : lifetime.signal;
          const response = await request(path, { ...init, signal }, requestedToken);
          if (response.status === 401 && !(await onlyOld(response)) && requestedToken === token)
            expire();
          return response;
        },
      },
    });
  }

  if (screen.page === "active") return activePage(screen.account, children);
  const setup = screen.page === "form" && screen.setup;
  const leaving = screen.page === "leaving" || screen.page === "retry";
  const title = leaving ? "Sign Out" : setup ? "Set Up Habits" : "Sign In";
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
    <main className="app account-page" data-theme="Match System">
      <PageTitle page={title} />
      <div>
        <div className="brand">
          <img src={logo} alt="" />
          Habits
        </div>
        <h1>{title}</h1>
        {screen.page === "form" && (
          <Credentials setup={setup} message={screen.message} open={open} refresh={refresh} />
        )}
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
      </div>
    </main>
  );
}
