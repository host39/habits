import {
  authRoutes,
  bindToServer,
  enrollPassword,
  errorResponseSchema,
  newPasswordSchema,
  opaqueLoginStartBodySchema,
  opaqueRegisterFinishRequestSchema,
  opaqueRegisterStartBodySchema,
  opaqueRegisterStartRequestSchema,
  retryAfterSecs,
  type SignInResponse,
  setupStatusBodySchema,
  signInBodySchema,
  userBodySchema,
} from "@rsauth/contracts";

export class AccountError extends Error {
  readonly wait?: number;
  readonly code?: string;

  constructor(message: string, code?: string, wait?: number) {
    super(message);
    this.code = code;
    this.wait = wait;
  }
}

function send(path: string, init: RequestInit, token?: string) {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const timeout = AbortSignal.timeout(15_000);
  return fetch(path, {
    ...init,
    headers,
    signal: init.signal ? AbortSignal.any([timeout, init.signal]) : timeout,
    cache: "no-store",
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
}

export function request(path: string, init: RequestInit, token: string) {
  const url = new URL(path, location.origin);
  const allowed = ["/api/v1/", `/api${authRoutes.vault}`];
  const tokens =
    path === `/api${authRoutes.accessTokens}` ||
    (init.method === "DELETE" &&
      path === `/api${authRoutes.accessToken(path.split("/").at(-1) ?? "")}`);
  const sharing = [authRoutes.sharing, authRoutes.sharingGroups].some(
    (route) => path === `/api${route}`
  );
  if (
    url.pathname !== path ||
    (!tokens && !sharing && !allowed.some((prefix) => path.startsWith(prefix))) ||
    url.origin !== location.origin
  )
    throw new Error("Invalid Habits API path.");
  return send(url.href, init, token);
}

async function check(response: Response) {
  if (response.ok) return;
  const error = errorResponseSchema.safeParse(await response.json().catch(() => undefined));
  if (!error.success) throw new AccountError("Habits is unavailable. Please try again.");
  const { code, error: message } = error.data;
  throw new AccountError(message, code, retryAfterSecs(error.data));
}

export async function readAccountSetup(signal: AbortSignal) {
  const response = await send(`/api${authRoutes.setup}`, { signal });
  await check(response);
  return setupStatusBodySchema.parse(await response.json()).data;
}

export async function needsSetup(signal: AbortSignal) {
  const data = await readAccountSetup(signal);
  if (!data.methods.includes("password"))
    throw new AccountError("Password sign-in is unavailable.");
  return data.needsSetup;
}

async function post(path: string, body: unknown, token?: string, signal?: AbortSignal) {
  const response = await send(
    `/api${path}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    },
    token
  );
  await check(response);
  if (response.status === 204) return;
  const result: unknown = await response.json();
  return result;
}

export async function enroll(enrollment: string, password: string, signal: AbortSignal) {
  const opaque = await import("@serenity-kit/opaque");
  await opaque.ready;
  return enrollPassword(
    (path, body) => post(path, body, undefined, signal),
    opaque.client,
    enrollment,
    password
  );
}

export async function signOut(token: string) {
  const response = await send(`/api${authRoutes.logout}`, { method: "POST" }, token);
  if (response.status !== 204 && response.status !== 401)
    throw new AccountError("Could not confirm sign-out. Please retry.");
}

/** Returns null when the server refuses the session. Other failures throw. */
export async function current(token: string, signal: AbortSignal) {
  const response = await send(`/api${authRoutes.me}`, { signal }, token);
  if (response.status === 401 || response.status === 403) return null;
  await check(response);
  return userBodySchema.parse(await response.json()).data;
}

const setupFields = opaqueRegisterStartRequestSchema.pick({ username: true }).extend({
  displayName: opaqueRegisterFinishRequestSchema.shape.displayName,
  setupToken: opaqueRegisterFinishRequestSchema.shape.setupToken.unwrap(),
  password: newPasswordSchema,
});

async function registration(
  password: string,
  target: { username: string } | { rekey: string; token: string }
) {
  const opaque = await import("@serenity-kit/opaque");
  await opaque.ready;
  const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({
    password,
  });
  const started =
    "username" in target
      ? await post(authRoutes.opaqueRegisterStart, {
          username: target.username,
          registrationRequest,
        })
      : await post(
          authRoutes.opaqueRekeyStart,
          { rekey: target.rekey, registrationRequest },
          target.token
        );
  const { data } = opaqueRegisterStartBodySchema.parse(started);
  const { registrationRecord, exportKey } = opaque.client.finishRegistration({
    clientRegistrationState,
    registrationResponse: data.registrationResponse,
    password,
  });
  return {
    record: { registration: data.registration, registrationRecord },
    exportKey: decode(exportKey),
  };
}

function decode(base64url: string) {
  const text = atob(base64url.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(text, (character) => character.charCodeAt(0));
}

/** `exportKeys` come from the password and never reach the server. The current one is first. */
export type Session = SignInResponse & { exportKeys: Uint8Array[] };

async function register(form: FormData): Promise<Session> {
  const fields = setupFields.safeParse({
    username: form.get("username"),
    password: form.get("password"),
    displayName: form.get("displayName"),
    setupToken: form.get("setupToken"),
  });
  if (!fields.success) throw new AccountError(fields.error.issues[0].message);
  const { username, password, displayName, setupToken } = fields.data;
  const { record, exportKey } = await registration(password, { username });
  const { data } = signInBodySchema.parse(
    await post(authRoutes.opaqueRegisterFinish, { ...record, displayName, setupToken })
  );
  return { ...data, exportKeys: [exportKey] };
}

/**
 * What this server knows the browser by. Attempts that send it have a lockout of their own, so a
 * stranger who guesses cannot lock the person out here. It opens nothing and stays after sign-out.
 * The browser keeps it for this server only.
 */
const deviceKey = (username: string) => `habits.device.${username.toLowerCase()}`;

async function login(username: string, password: string): Promise<Session> {
  const opaque = await import("@serenity-kit/opaque");
  await opaque.ready;
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
  const { data } = opaqueLoginStartBodySchema.parse(
    await post(authRoutes.opaqueLoginStart, {
      username,
      credentialRequest: startLoginRequest,
      device: localStorage.getItem(deviceKey(username)) ?? undefined,
    })
  );
  const login = opaque.client.finishLogin({
    clientLoginState,
    loginResponse: data.credentialResponse,
    password,
  });
  if (!login) throw new AccountError("Invalid username or password.");
  const exportKeys = [decode(login.exportKey)];
  const { data: session } = signInBodySchema.parse(
    await post(authRoutes.opaqueLoginFinish, {
      login: data.login,
      credentialFinalization: login.finishLoginRequest,
      // Every request goes to the page's own origin. No other server can pass this sign-in on.
      serverProof: await bindToServer(location.origin, login.sessionKey),
    })
  );
  if (session.device) localStorage.setItem(deviceKey(username), session.device);
  if (session.rekey) {
    try {
      const { rekey, token } = session;
      const { record, exportKey } = await registration(password, { rekey, token });
      await post(authRoutes.opaqueRekeyFinish, record, token);
      exportKeys.unshift(exportKey);
    } catch {
      await signOut(session.token);
      throw new AccountError("Could not update sign-in details. Please try again.");
    }
  }
  return { ...session, exportKeys };
}

/** A new session of the same person. The caller signs the old one out. */
export async function confirm(username: string, id: string, password: string): Promise<Session> {
  const session = await login(username, password);
  if (session.user.id === id) return session;
  await signOut(session.token);
  throw new AccountError("This password belongs to another account.");
}

export async function signIn(fields: FormData, setup: boolean): Promise<Session> {
  const session = await (setup
    ? register(fields)
    : login(String(fields.get("username")).trim(), String(fields.get("password"))));
  if (session.user.disabled || session.user.pending) {
    await signOut(session.token);
    throw new AccountError("This account is not active. Contact your administrator.");
  }
  return session;
}
