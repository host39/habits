import { authRoutes } from "@rsauth/contracts";
import { AccountError } from "@web/auth/client";
import { AccountProblem } from "@web/auth/controls";
import { useEffect, useRef, useState } from "react";

const challenge = `/api${authRoutes.emailCaptcha}`;

export function useMailCaptcha(required: boolean) {
  const widget = useRef<HTMLElementTagNameMap["altcha-widget"]>(null);
  const [proof, setProof] = useState<string>();
  return {
    required,
    widget,
    setProof,
    ready: !required || Boolean(proof),
    take() {
      if (!required) return;
      if (!proof || widget.current?.getState() !== "verified") {
        throw new AccountError("Complete the security check before requesting an email.");
      }
      // A proof can be consumed even when delivery or the network fails.
      widget.current.reset();
      setProof(undefined);
      return proof;
    },
  };
}

export function MailCaptcha({ captcha }: { captcha: ReturnType<typeof useMailCaptcha> }) {
  const [attempt, setAttempt] = useState(0);
  if (!captcha.required) return null;
  return (
    <CaptchaWidget
      key={attempt}
      captcha={captcha}
      retry={() => setAttempt((previous) => previous + 1)}
    />
  );
}

function CaptchaWidget({
  captcha,
  retry,
}: {
  captcha: ReturnType<typeof useMailCaptcha>;
  retry: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const { widget, setProof } = captcha;
  useEffect(() => {
    const container = host.current;
    if (!container) return;
    const lifecycle = new AbortController();
    const { signal } = lifecycle;
    async function mount(target: HTMLDivElement) {
      await Promise.all([import("altcha/external"), import("altcha/altcha.css")]);
      if (signal.aborted) return;
      globalThis.$altcha.algorithms.set(
        "PBKDF2/SHA-256",
        () => new Worker(new URL("./mail-captcha.worker.js", import.meta.url), { type: "module" })
      );
      const element = document.createElement("altcha-widget");
      element.setAttribute("challenge", challenge);
      element.addEventListener(
        "statechange",
        (event) => {
          const detail = (event as CustomEvent<{ state: string; payload?: string }>).detail;
          setProof(detail.state === "verified" ? detail.payload : undefined);
        },
        { signal }
      );
      target.append(element);
      // ALTCHA exposes its methods after the custom element's asynchronous connection.
      await Promise.resolve();
      if (signal.aborted) return;
      await element.configure({
        auto: "onload",
        credentials: "omit",
        hideFooter: true,
        humanInteractionSignature: false,
        workers: 1,
        fetch(input, init) {
          if (
            typeof input !== "string" ||
            new URL(input, location.origin).href !== location.origin + challenge
          ) {
            return Promise.reject(new Error("Unexpected security check URL."));
          }
          return fetch(input, {
            ...init,
            cache: "no-store",
            credentials: "omit",
            mode: "same-origin",
            redirect: "error",
            referrerPolicy: "no-referrer",
            signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          });
        },
      });
      if (!signal.aborted) {
        widget.current = element;
        setStatus("ready");
      }
    }
    void mount(container).catch(() => {
      if (signal.aborted) return;
      container.replaceChildren();
      setStatus("failed");
    });
    return () => {
      lifecycle.abort();
      widget.current = null;
      container.replaceChildren();
      setProof(undefined);
    };
  }, [setProof, widget]);
  return (
    <div>
      <div ref={host} />
      {status === "loading" && <p role="status">Loading the security check…</p>}
      {status === "failed" && (
        <>
          <AccountProblem message="Could not load the security check." />
          <button type="button" onClick={retry}>
            Try Security Check Again
          </button>
        </>
      )}
    </div>
  );
}
