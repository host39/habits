import {
  authRoutes,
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
  if (
    !path.startsWith("/api/v1/") ||
    !url.pathname.startsWith("/api/v1/") ||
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

export async function needsSetup(signal: AbortSignal) {
  const response = await send(`/api${authRoutes.setup}`, { signal });
  await check(response);
  const { data } = setupStatusBodySchema.parse(await response.json());
  if (!data.methods.includes("password"))
    throw new AccountError("Password sign-in is unavailable.");
  return data.needsSetup;
}

async function post(path: string, body: unknown, token?: string) {
  const response = await send(
    `/api${path}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    token
  );
  await check(response);
  if (response.status === 204) return;
  const result: unknown = await response.json();
  return result;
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
  const { registrationRecord } = opaque.client.finishRegistration({
    clientRegistrationState,
    registrationResponse: data.registrationResponse,
    password,
  });
  return { registration: data.registration, registrationRecord };
}

async function register(form: FormData) {
  const fields = setupFields.safeParse({
    username: form.get("username"),
    password: form.get("password"),
    displayName: form.get("displayName"),
    setupToken: form.get("setupToken"),
  });
  if (!fields.success) throw new AccountError(fields.error.issues[0].message);
  const { username, password, displayName, setupToken } = fields.data;
  const record = await registration(password, { username });
  return signInBodySchema.parse(
    await post(authRoutes.opaqueRegisterFinish, { ...record, displayName, setupToken })
  ).data;
}

async function login(form: FormData) {
  const username = String(form.get("username")).trim();
  const password = String(form.get("password"));
  const opaque = await import("@serenity-kit/opaque");
  await opaque.ready;
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
  const { data } = opaqueLoginStartBodySchema.parse(
    await post(authRoutes.opaqueLoginStart, { username, credentialRequest: startLoginRequest })
  );
  const login = opaque.client.finishLogin({
    clientLoginState,
    loginResponse: data.credentialResponse,
    password,
  });
  if (!login) throw new AccountError("Invalid username or password.");
  const { data: session } = signInBodySchema.parse(
    await post(authRoutes.opaqueLoginFinish, {
      login: data.login,
      credentialFinalization: login.finishLoginRequest,
    })
  );
  if (session.rekey) {
    try {
      const { rekey, token } = session;
      const record = await registration(password, { rekey, token });
      await post(authRoutes.opaqueRekeyFinish, record, token);
    } catch {
      await signOut(session.token);
      throw new AccountError("Could not update sign-in details. Please try again.");
    }
  }
  return session;
}

export async function signIn(fields: FormData, setup: boolean): Promise<SignInResponse> {
  const session = await (setup ? register(fields) : login(fields));
  if (session.user.disabled || session.user.pending) {
    await signOut(session.token);
    throw new AccountError("This account is not active. Contact your administrator.");
  }
  return session;
}
