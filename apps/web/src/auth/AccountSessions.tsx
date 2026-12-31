import { authRoutes, type SessionResponse, sessionListBodySchema } from "@rsauth/contracts";
import type { Account } from "@web/auth/AccountGate";
import { checkAccountResponse } from "@web/auth/client";
import { AccountProblem, useAccountAction } from "@web/auth/controls";
import { Dialog } from "@web/routes/home/Dialog";
import { useEffect, useId, useState } from "react";

type SessionList =
  { state: "loading" | "unavailable" | "failed" } | { state: "ready"; items: SessionResponse[] };
type Target = { session: SessionResponse } | "others";

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const browsers: [RegExp, string][] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];
const systems: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bMacintosh\b/, "Mac"],
  [/\bLinux\b/, "Linux"],
];

function sessionName(session: SessionResponse) {
  if (session.current) return "This Device";
  const browser = browsers.find(([pattern]) => pattern.test(session.userAgent))?.[1];
  const system = systems.find(([pattern]) => pattern.test(session.userAgent))?.[1];
  if (browser && system) return `${browser} on ${system}`;
  return browser ?? system ?? "Other Device";
}

function SessionTime({ value }: { value: string }) {
  return <time dateTime={value}>{dateTime.format(new Date(value))}</time>;
}

async function revokeSession(account: NonNullable<Account>, target: Target, signal: AbortSignal) {
  if (target === "others") {
    const response = await account.request(`/api${authRoutes.revokeOtherSessions}`, {
      method: "POST",
      signal,
    });
    await checkAccountResponse(response);
    return "Other sessions signed out.";
  }
  const response = await account.request(`/api${authRoutes.session(target.session.id)}`, {
    method: "DELETE",
    signal,
  });
  if (response.status === 404) return "This session already ended.";
  await checkAccountResponse(response);
  return "Session signed out.";
}

export default function AccountSessions({ account }: { account: NonNullable<Account> }) {
  const heading = useId();
  const [result, setResult] = useState<{
    account: NonNullable<Account>;
    revision: number;
    list: SessionList;
  }>();
  const [revision, setRevision] = useState(0);
  const list: SessionList =
    result?.account === account && result.revision === revision
      ? result.list
      : { state: "loading" };
  const [target, setTarget] = useState<Target>();
  const [notice, setNotice] = useState("");
  const action = useAccountAction();

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    function show(list: SessionList) {
      if (!signal.aborted) setResult({ account, revision, list });
    }
    async function read() {
      const response = await account.request(`/api${authRoutes.sessions}`, { signal });
      if (response.status === 404) {
        show({ state: "unavailable" });
        return;
      }
      await checkAccountResponse(response);
      const { items } = sessionListBodySchema.parse(await response.json());
      show({ state: "ready", items });
    }
    void read().catch(() => show({ state: "failed" }));
    return () => controller.abort();
  }, [account, revision]);

  function reload() {
    setRevision((previous) => previous + 1);
  }

  function confirm(next: Target) {
    action.clear();
    setNotice("");
    setTarget(next);
  }

  function close() {
    if (action.pending) return;
    setTarget(undefined);
    action.clear();
  }

  function revoke(next: Target) {
    void action.run(async (signal) => {
      const message = await revokeSession(account, next, signal);
      if (signal.aborted) return;
      setTarget(undefined);
      setNotice(message);
      reload();
    });
  }

  const items = list.state === "ready" ? list.items : [];
  const canManage = items.filter((item) => item.current).length === 1;
  const hasOthers = items.some((item) => !item.current);
  const title = target === "others" ? "Sign Out Other Sessions" : "Sign Out Session";

  return (
    <section aria-labelledby={heading}>
      <h3 id={heading}>Active Sessions</h3>
      {list.state === "loading" && <p role="status">Loading active sessions…</p>}
      {list.state === "unavailable" && <p>Session management is unavailable for this sign-in.</p>}
      {list.state === "failed" && (
        <>
          <AccountProblem message="Habits could not load your active sessions." />
          <button type="button" onClick={reload}>
            Try Again
          </button>
        </>
      )}
      {list.state === "ready" && (
        <>
          <ul aria-label="Signed-In Devices">
            {items.map((session) => (
              <li className="setting" key={session.id}>
                <span>
                  <span>{sessionName(session)}</span>
                  <small>
                    Signed in <SessionTime value={session.createdAt} />
                  </small>
                  <small>
                    Last active <SessionTime value={session.lastUsedAt} />
                  </small>
                  {session.ip && <small>{session.ip}</small>}
                </span>
                {canManage && !session.current && (
                  <div>
                    <button type="button" onClick={() => confirm({ session })}>
                      Sign Out Session
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {canManage ? (
            hasOthers ? (
              <div className="setting">
                <span>All other signed-in devices</span>
                <div>
                  <button type="button" onClick={() => confirm("others")}>
                    Sign Out Other Sessions
                  </button>
                </div>
              </div>
            ) : (
              <p>No other active sessions.</p>
            )
          ) : (
            <p>
              Habits could not identify this session. Sign out and sign in again to manage devices.
            </p>
          )}
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      {target && (
        <Dialog title={title} close={close} dismissable={!action.pending}>
          <div className="dialog-body account-stack">
            <p>
              {target === "others"
                ? "All your other devices will need to sign in again. This device stays signed in."
                : `${sessionName(target.session)} will need to sign in again.`}
            </p>
            <AccountProblem message={action.error} />
            <div className="actions">
              <button type="button" disabled={action.pending} onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                className="warning"
                disabled={action.busy}
                onClick={() => revoke(target)}
              >
                {action.pending ? "Signing Out…" : title}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </section>
  );
}
