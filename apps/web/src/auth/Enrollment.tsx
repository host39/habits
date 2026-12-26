import type { PasswordSetResponse } from "@rsauth/contracts";
import logo from "@web/assets/images/habits-icon.svg";
import "@web/assets/styles/auth.css";
import { AccountError, enroll, readAccountSetup } from "@web/auth/client";
import {
  enrollmentRevision,
  forgetEnrollment,
  readEnrollment,
  subscribeEnrollment,
} from "@web/auth/enrollment-link";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { DefaultLoading } from "@web/components/Suspense/DefaultLoading";
import { type SubmitEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "react-router-dom";

type Setup = "loading" | "ready" | "unavailable" | "error";

export default function Enrollment() {
  const revision = useSyncExternalStore(subscribeEnrollment, enrollmentRevision);
  return <EnrollmentForm key={revision} />;
}

function EnrollmentForm() {
  const [token] = useState(readEnrollment);
  const [setup, setSetup] = useState<Setup>(token ? "loading" : "unavailable");
  const [error, setError] = useState<string>();
  const [completed, setCompleted] = useState<PasswordSetResponse>();
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | undefined>(undefined);

  useEffect(() => {
    if (!token || setup !== "loading") return;
    const controller = new AbortController();
    const { signal } = controller;
    void readAccountSetup(signal).then(
      (capabilities) => {
        if (!signal.aborted) {
          setSetup(
            capabilities.administratorPasswordEnrollment && !capabilities.needsSetup
              ? "ready"
              : "unavailable"
          );
        }
      },
      () => {
        if (!signal.aborted) setSetup("error");
      }
    );
    return () => controller.abort();
  }, [setup, token]);

  useEffect(
    () => () => {
      active.current?.abort();
      active.current = undefined;
    },
    []
  );

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || active.current) return;
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    if (password !== data.get("confirmation")) {
      setError("The passwords do not match.");
      return;
    }
    event.currentTarget.reset();
    void update(token, password);
  }

  async function update(enrollment: string, password: string) {
    setError(undefined);
    setBusy(true);
    const controller = new AbortController();
    active.current = controller;
    try {
      const result = await enroll(enrollment, password, controller.signal);
      if (!controller.signal.aborted) {
        forgetEnrollment();
        setCompleted(result);
      }
    } catch (reason) {
      if (!controller.signal.aborted)
        setError(
          reason instanceof AccountError
            ? reason.message
            : "Could not update your password. If the request was interrupted, try signing in first."
        );
    } finally {
      if (active.current === controller) {
        active.current = undefined;
        setBusy(false);
      }
    }
  }

  const title = completed
    ? "Password Updated"
    : setup === "unavailable"
      ? "Recovery Unavailable"
      : "Choose a New Password";
  if (setup === "loading") return <DefaultLoading />;
  return (
    <main className="app account-page" data-theme="Match System">
      <PageTitle page={title} />
      <div>
        <div className="brand">
          <img src={logo} alt="" />
          Habits
        </div>
        <h1>{title}</h1>
        {completed ? (
          <>
            <p role="status">Sign in with your new password.</p>
            {completed.contentNeedsKey ? (
              <p>
                Encrypted data requires an existing unlock method, such as a recovery key or an
                unlocked device. If your old password unlocked data, replace its stale password slot
                after unlocking with another method.
              </p>
            ) : (
              <p>Your encrypted data stays in place.</p>
            )}
          </>
        ) : setup === "ready" ? (
          <>
            <p>Use the enrollment link your administrator sent after verifying your identity.</p>
            <form aria-label="Choose a New Password" onSubmit={submit}>
              <label>
                New Password
                <input
                  type="password"
                  name="password"
                  autoComplete="new-password"
                  minLength={12}
                  required
                  readOnly={busy}
                />
              </label>
              <label>
                Confirm New Password
                <input
                  type="password"
                  name="confirmation"
                  autoComplete="new-password"
                  required
                  readOnly={busy}
                />
              </label>
              {error && (
                <p className="error-banner" role="alert">
                  {error}
                </p>
              )}
              <button type="submit" className="primary" disabled={busy}>
                Set Password
              </button>
            </form>
          </>
        ) : setup === "error" ? (
          <>
            <p role="alert">Could not check account setup. Please try again.</p>
            <button type="button" className="primary" onClick={() => setSetup("loading")}>
              Try Again
            </button>
          </>
        ) : (
          <p>Ask your administrator for an enrollment link after verifying your identity.</p>
        )}
        <Link to="/" onClick={forgetEnrollment}>
          {completed ? "Sign In" : "Back to Sign In"}
        </Link>
      </div>
    </main>
  );
}
