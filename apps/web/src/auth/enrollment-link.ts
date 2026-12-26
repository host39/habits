export const enrollmentPath = "/auth/enroll";

let enrollment: string | undefined;
let revision = 0;
const listeners = new Set<() => void>();

/** Capture a provider link before the hosted app starts loading its screens. */
export function captureEnrollment(page: Window) {
  const { pathname, hash } = page.location;
  if (pathname !== enrollmentPath || !hash) return;
  page.history.replaceState(page.history.state, "", enrollmentPath);
  const token = hash.slice(1);
  enrollment = page.isSecureContext && /^[A-Za-z0-9_-]+$/.test(token) ? token : undefined;
  notify();
}

function notify() {
  revision += 1;
  for (const listener of listeners) listener();
}

export function enrollmentRevision() {
  return revision;
}

export function subscribeEnrollment(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readEnrollment() {
  return enrollment;
}

export function forgetEnrollment() {
  enrollment = undefined;
}

/** A browser may restore the same document after navigating away. Require a fresh link then. */
export function forgetRestoredEnrollment(event: PageTransitionEvent) {
  if (!event.persisted || !enrollment) return;
  forgetEnrollment();
  notify();
}
