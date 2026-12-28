import { useSyncExternalStore } from "react";

export const accountPath = {
  signIn: "/",
  recover: "/auth/recover",
  enroll: "/auth/enroll",
  email: "/auth/email",
};

type Landing = { path: string; token?: string };
const linkPaths = [accountPath.recover, accountPath.enroll, accountPath.email];

function captureLanding(): Landing | undefined {
  const { pathname, hash } = window.location;
  if (!import.meta.env.HABITS_SERVER || !hash || !linkPaths.includes(pathname)) return;
  window.history.replaceState(window.history.state, "", pathname);

  const fragment = hash.slice(1);
  const tokens = new URLSearchParams(fragment).getAll("token");
  const token = pathname === accountPath.enroll ? fragment : tokens.length === 1 ? tokens[0] : "";
  return { path: pathname, token: token && /^[A-Za-z0-9_-]+$/.test(token) ? token : undefined };
}

let landing = captureLanding();
let revision = 0;
const listeners = new Set<() => void>();

function replaceLanding(next: Landing | undefined) {
  landing = next;
  revision += 1;
  for (const listener of listeners) listener();
}

if (import.meta.env.HABITS_SERVER) {
  window.addEventListener("hashchange", () => {
    const next = captureLanding();
    if (next) replaceLanding(next);
  });
  // React may still hold the consumed fragment when the browser restores this document.
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && linkPaths.includes(window.location.pathname)) replaceLanding(undefined);
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLandingRevision() {
  return useSyncExternalStore(subscribe, () => revision);
}

export function readLanding(path: string): Landing | undefined {
  return landing?.path === path ? landing : undefined;
}

export function forgetLanding() {
  landing = undefined;
}
