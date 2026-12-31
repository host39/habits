import logo from "@web/assets/images/habits-icon.svg";
import { AccountError, readAccountSetup } from "@web/auth/client";

import { PageTitle } from "@web/components/Layout/PageTitle";
import {
  type InputHTMLAttributes,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { ZodError } from "zod";

export function AccountCard({ title, children }: { title: string; children: ReactNode }) {
  const focusHeading = useCallback((heading: HTMLHeadingElement | null) => heading?.focus(), []);
  return (
    <main className="app account-page" data-theme="Match System">
      <PageTitle page={title} />
      <div>
        <div className="brand">
          <img src={logo} alt="" />
          Habits
        </div>
        <h1 key={title} tabIndex={-1} ref={focusHeading}>
          {title}
        </h1>
        {children}
      </div>
    </main>
  );
}

export function AccountField({
  label,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input {...props} id={id} />
    </div>
  );
}

export function AccountProblem({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="error-banner">
      {message}
    </p>
  ) : null;
}

function explainError(error: unknown) {
  if (error instanceof AccountError) return error.message;
  if (error instanceof DOMException && error.name === "NotAllowedError")
    return "The security key prompt was canceled or timed out. Try again.";
  if (error instanceof ZodError)
    return error.issues[0]?.message ?? "Check your entry and try again.";
  return "Could not complete the request. Check your connection and try again.";
}

export function useClock(active: boolean) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const interval = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(interval);
  }, [active]);
  return now;
}

function actionProblem(caught: unknown) {
  const message = explainError(caught);
  if (!(caught instanceof AccountError)) return { message, retryAt: 0 };
  return {
    message,
    status: caught.status,
    retryAt: caught.wait ? Date.now() + caught.wait * 1000 : 0,
  };
}

export function useAccountAction() {
  const request = useRef<AbortController | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<ReturnType<typeof actionProblem>>();
  const retryAt = problem?.retryAt ?? 0;
  const now = useClock(retryAt > Date.now());
  const wait = Math.max(0, Math.ceil((retryAt - Math.max(now, Date.now())) / 1000));

  useLayoutEffect(() => () => request.current?.abort(), []);

  const run = async (action: (signal: AbortSignal) => Promise<void>) => {
    if (request.current || retryAt > Date.now()) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setProblem(undefined);
    try {
      await action(controller.signal);
    } catch (caught) {
      if (!controller.signal.aborted) setProblem(actionProblem(caught));
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  };

  return {
    run,
    pending,
    busy: pending || wait > 0,
    error: wait > 0 ? `${problem?.message} Try again in ${wait} seconds.` : problem?.message,
    status: problem?.status,
    clear: () => setProblem(undefined),
  };
}

export function useAccountSetup(enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    attempt: number;
    setup?: Awaited<ReturnType<typeof readAccountSetup>>;
    error?: string;
  }>();
  useEffect(() => {
    if (!enabled) return;
    const request = new AbortController();
    readAccountSetup(request.signal).then(
      (setup) => {
        if (!request.signal.aborted) setResult({ attempt, setup });
      },
      (failure: unknown) => {
        if (!request.signal.aborted) setResult({ attempt, error: explainError(failure) });
      }
    );
    return () => request.abort();
  }, [attempt, enabled]);

  const latest = result?.attempt === attempt ? result : undefined;
  return {
    setup: latest?.setup,
    error: latest?.error,
    retry: () => setAttempt((next) => next + 1),
  };
}

export function AccountLoading({ error, retry }: { error?: string; retry: () => void }) {
  return (
    <AccountCard title="Account Access">
      {error ? (
        <div className="account-stack">
          <AccountProblem message={error} />
          <button type="button" className="primary" onClick={retry}>
            Try Again
          </button>
        </div>
      ) : (
        <p role="status">Connecting to the account server…</p>
      )}
    </AccountCard>
  );
}
