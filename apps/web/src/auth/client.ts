import {
  type AccessTokenChoice,
  authRoutes,
  bindToServer,
  codeForServer,
  emailChangeBodySchema,
  emailChangeRequestSchema,
  emailConfirmRequestSchema,
  emailDeviceBodySchema,
  emailStartBodySchema,
  emailStartRequestSchema,
  emailVerifyRequestSchema,
  errorResponseSchema,
  type MfaChallengeResponse,
  mfaChallengeBodySchema,
  mfaCodeRequestSchema,
  mfaVerifyRequestSchema,
  newPasswordSchema,
  opaqueConfirmRequestSchema,
  opaqueLoginStartBodySchema,
  opaquePasswordFinishRequestSchema,
  opaquePasswordStartBodySchema,
  opaquePasswordStartRequestSchema,
  opaqueRegisterFinishRequestSchema,
  opaqueRegisterStartBodySchema,
  opaqueRegisterStartRequestSchema,
  passkeyBeginBodySchema,
  passkeyFinishRequestSchema,
  passkeyResponseSchema,
  passwordSetBodySchema,
  redeemPasswordRecovery,
  retryAfterSecs,
  type SignInResponse,
  sessionResponseSchema,
  setupStatusBodySchema,
  signInBodySchema,
  startPasswordRecovery,
  totpBeginRequestSchema,
  totpConfirmRequestSchema,
  totpSetupBodySchema,
  userBodySchema,
  webauthnBeginRequestSchema,
  webauthnRequestBodySchema,
  webauthnStepUpRequestSchema,
  webauthnVerifyRequestSchema,
} from "@rsauth/contracts";
import { getSecurityCredential, supportsSecurityKeys } from "@web/auth/webauthn";

export class AccountError extends Error {
  readonly wait?: number;
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, code?: string, wait?: number, status?: number) {
    super(message);
    this.code = code;
    this.wait = wait;
    this.status = status;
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

const accountRoutes: Readonly<Record<string, readonly string[]>> = {
  GET: [authRoutes.setup, authRoutes.me, authRoutes.sessions, authRoutes.passkeys],
  POST: [
    authRoutes.totpBegin,
    authRoutes.totpConfirm,
    authRoutes.mfaStepUp,
    authRoutes.recoveryCodes,
    authRoutes.revokeOtherSessions,
    authRoutes.webauthnRegisterBegin,
    authRoutes.webauthnRegisterFinish,
    authRoutes.webauthnStepUpBegin,
    authRoutes.webauthnStepUpFinish,
  ],
  DELETE: [authRoutes.totp, authRoutes.recoveryCodes],
};

function permitsAccountRoute(path: string, method: string) {
  if (accountRoutes[method]?.some((route) => path === `/api${route}`)) return true;
  const id = path.split("/").at(-1) ?? "";
  if (
    (method === "DELETE" || method === "PATCH") &&
    path === `/api${authRoutes.passkey(id)}` &&
    passkeyResponseSchema.shape.id.safeParse(id).success
  )
    return true;
  return (
    method === "DELETE" &&
    path === `/api${authRoutes.session(id)}` &&
    sessionResponseSchema.shape.id.safeParse(id).success
  );
}

export function request(path: string, init: RequestInit, token: string) {
  const url = new URL(path, location.origin);
  const paginatedRetiredKeys =
    url.pathname === `/api${authRoutes.vaultRetired}` &&
    /^\?after=\d+$/.test(url.search) &&
    path === url.pathname + url.search;
  if (url.origin !== location.origin || (url.pathname !== path && !paginatedRetiredKeys)) {
    throw new Error("Invalid Habits API path.");
  }
  const tokens =
    path === `/api${authRoutes.accessTokens}` ||
    (init.method === "DELETE" &&
      path === `/api${authRoutes.accessToken(path.split("/").at(-1) ?? "")}`);
  const records = ["/api/v1/", `/api${authRoutes.vault}`].some((prefix) => path.startsWith(prefix));
  const sharing = [authRoutes.sharing, authRoutes.sharingGroups].some(
    (route) => path === `/api${route}`
  );
  if (!tokens && !sharing && !records && !permitsAccountRoute(path, init.method ?? "GET")) {
    throw new Error("Invalid Habits API path.");
  }
  return send(url.href, init, token);
}

async function check(response: Response) {
  if (response.ok) return;
  const error = errorResponseSchema.safeParse(await response.json().catch(() => undefined));
  const retry = response.headers.get("Retry-After");
  const wait = retry && /^\d+$/.test(retry) ? Number(retry) : undefined;
  throw new AccountError(
    error.data?.error ?? "Habits is unavailable. Please try again.",
    error.data?.code,
    (error.success ? retryAfterSecs(error.data) : undefined) ?? wait,
    response.status
  );
}

export { check as checkAccountResponse };

export async function readAccountSetup(
  signal: AbortSignal,
  fetchSetup: (path: string, init: RequestInit) => Promise<Response> = send
) {
  const response = await fetchSetup(`/api${authRoutes.setup}`, { signal });
  await check(response);
  const { data } = setupStatusBodySchema.parse(await response.json());
  return { ...data, trusted: response.headers.get("Habits-Account-Origin") === location.origin };
}

async function post(path: string, body: unknown, token?: string, signal?: AbortSignal) {
  const response = await send(
    `/api${path}`,
    {
      method: "POST",
      signal,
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

const setupFields = (minLength: number) =>
  opaqueRegisterStartRequestSchema.pick({ username: true }).extend({
    displayName: opaqueRegisterFinishRequestSchema.shape.displayName,
    setupToken: opaqueRegisterFinishRequestSchema.shape.setupToken.unwrap(),
    password: newPasswordSchema(minLength),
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

async function register(form: FormData, signal: AbortSignal): Promise<Session> {
  const setup = await readAccountSetup(signal);
  const fields = setupFields(setup.passwordMinLength).safeParse({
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

export type Verify = (
  challenge: MfaChallengeResponse,
  signal: AbortSignal
) => Promise<SignInResponse>;

type SecondStep = (challenge: MfaChallengeResponse) => Promise<SignInResponse>;

async function completeSignIn(response: unknown, verify: SecondStep) {
  const challenge = mfaChallengeBodySchema.safeParse(response);
  if (!challenge.success) return signInBodySchema.parse(response).data;
  const { rekey, device } = challenge.data.data;
  const signed = await verify(challenge.data.data);
  return { ...signed, rekey: rekey ?? signed.rekey, device: device ?? signed.device };
}

export async function signInSecondFactor(challenge: string, code: string, signal: AbortSignal) {
  const body = mfaVerifyRequestSchema.parse({ challenge, code });
  signal.throwIfAborted();
  return signInBodySchema.parse(await post(authRoutes.mfaVerify, body)).data;
}

export async function beginAuthenticatorEnrollment(challenge: string, signal: AbortSignal) {
  const body = totpBeginRequestSchema.parse({ challenge });
  return totpSetupBodySchema.parse(await accountPost(signal)(authRoutes.totpBegin, body)).data;
}

export async function finishAuthenticatorEnrollment(
  challenge: string,
  code: string,
  accessTokens: AccessTokenChoice | undefined,
  signal: AbortSignal
) {
  const body = totpConfirmRequestSchema.parse({ challenge, code, accessTokens });
  signal.throwIfAborted();
  return signInBodySchema.parse(await post(authRoutes.totpConfirm, body)).data;
}

export async function signInSecurityKey(challenge: string, signal: AbortSignal) {
  const sendAccount = accountPost(signal);
  const begin = webauthnBeginRequestSchema.parse({ challenge });
  const { data } = webauthnRequestBodySchema.parse(
    await sendAccount(authRoutes.webauthnBegin, begin)
  );
  const credential = await getSecurityCredential(data, signal);
  const body = webauthnVerifyRequestSchema.parse({ challenge, credential });
  signal.throwIfAborted();
  return signInBodySchema.parse(await post(authRoutes.webauthnFinish, body)).data;
}

type AccountRequest = (path: string, init?: RequestInit) => Promise<Response>;

export async function hasSecurityKey(request: AccountRequest, signal: AbortSignal) {
  if (!supportsSecurityKeys()) return false;
  const response = await request(`/api${authRoutes.me}`, { signal });
  await check(response);
  return (
    userBodySchema.parse(await response.json()).data.mfa?.factors.includes("webauthn") === true
  );
}

export async function securityKeyProof(request: AccountRequest, signal: AbortSignal) {
  const response = await request(`/api${authRoutes.webauthnStepUpBegin}`, {
    method: "POST",
    signal,
  });
  await check(response);
  const { data } = webauthnRequestBodySchema.parse(await response.json());
  return getSecurityCredential(data, signal);
}

export async function securityKeyStepUp(request: AccountRequest, signal: AbortSignal) {
  const credential = await securityKeyProof(request, signal);
  const response = await request(`/api${authRoutes.webauthnStepUpFinish}`, {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(webauthnStepUpRequestSchema.parse({ credential })),
  });
  await check(response);
}

async function passwordProof(username: string, password: string, signal?: AbortSignal) {
  const opaque = await import("@serenity-kit/opaque");
  await opaque.ready;
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
  const { data } = opaqueLoginStartBodySchema.parse(
    await post(
      authRoutes.opaqueLoginStart,
      {
        username,
        credentialRequest: startLoginRequest,
        device: localStorage.getItem(deviceKey(username)) ?? undefined,
      },
      undefined,
      signal
    )
  );
  const login = opaque.client.finishLogin({
    clientLoginState,
    loginResponse: data.credentialResponse,
    password,
  });
  if (!login) throw new AccountError("Invalid username or password.");
  return {
    exportKey: login.exportKey,
    proof: {
      login: data.login,
      credentialFinalization: login.finishLoginRequest,
      // Every request goes to the page's own origin. No other server can pass this sign-in on.
      serverProof: await bindToServer(location.origin, login.sessionKey),
    },
  };
}

async function login(
  username: string,
  password: string,
  verify: SecondStep,
  signal?: AbortSignal
): Promise<Session> {
  const { proof, exportKey } = await passwordProof(username, password, signal);
  signal?.throwIfAborted();
  const session = await completeSignIn(await post(authRoutes.opaqueLoginFinish, proof), verify);
  if (signal?.aborted) {
    await signOut(session.token);
    signal.throwIfAborted();
  }
  const exportKeys = [decode(exportKey)];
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
export async function confirm(
  username: string,
  id: string,
  password: string,
  verify: SecondStep
): Promise<Session> {
  const session = await login(username, password, verify);
  if (session.user.id === id) return session;
  await signOut(session.token);
  throw new AccountError("This password belongs to another account.");
}

export async function signIn(
  fields: FormData,
  setup: boolean,
  verify: SecondStep,
  signal: AbortSignal
): Promise<Session> {
  const username = String(fields.get("username")).trim();
  const password = String(fields.get("password"));
  if (!setup) return active(await login(username, password, verify, signal));

  const session = await register(fields, signal);
  const continueSignIn = () =>
    new AccountError("Account created. Sign in to continue.", "REGISTRATION_CLOSED");
  try {
    const user = await current(session.token, signal);
    if (!user) throw continueSignIn();
    if (!needsAuthenticatorEnrollment(user)) return active({ ...session, user });
  } catch {
    for (const key of session.exportKeys) key.fill(0);
    await signOut(session.token).catch(() => undefined);
    throw continueSignIn();
  }
  for (const key of session.exportKeys) key.fill(0);
  try {
    await signOut(session.token);
    return active(await login(username, password, verify, signal));
  } catch {
    throw continueSignIn();
  }
}

export function needsAuthenticatorEnrollment(user: SignInResponse["user"]) {
  return user.mfa?.required === true && user.mfa.factors.length === 0;
}

export async function signInPasskey(signal: AbortSignal) {
  const sendAccount = accountPost(signal);
  const { data } = passkeyBeginBodySchema.parse(await sendAccount(authRoutes.passkeyBegin, {}));
  const credential = await getSecurityCredential(data.options, signal);
  const body = passkeyFinishRequestSchema.parse({ token: data.token, credential });
  signal.throwIfAborted();
  const { data: signed } = signInBodySchema.parse(await post(authRoutes.passkeyFinish, body));
  if (signal.aborted) {
    await signOut(signed.token).catch(() => undefined);
    signal.throwIfAborted();
  }
  return active({ ...signed, exportKeys: [] });
}

async function active(session: Session) {
  if (session.user.disabled || session.user.pending) {
    await signOut(session.token);
    throw new AccountError("This account is not active. Contact your administrator.");
  }
  if (session.user.email) void rememberEmailDevice(session.token, session.user.email);
  return session;
}

export function accountPost(signal: AbortSignal) {
  return (path: string, body: unknown) => post(path, body, undefined, signal);
}

export async function bindMailCode(entered: string) {
  const code = await codeForServer(location.origin, entered);
  if (!code) throw new AccountError("Check the code and make sure it was sent for this server.");
  return code;
}

export async function redeemRecoveryProof(proof: MailProof, signal: AbortSignal) {
  const request = "code" in proof ? { ...proof, code: await bindMailCode(proof.code) } : proof;
  return redeemPasswordRecovery(accountPost(signal), request);
}

type MailProof = { email: string; code: string; request: string } | { token: string };

const emailDeviceKey = (email: string) => `habits.email-device.${email.trim().toLowerCase()}`;

function knownEmailDevice(email: string) {
  try {
    const value = localStorage.getItem(emailDeviceKey(email));
    if (!value) return;
    const remembered = emailDeviceBodySchema.safeParse({ data: JSON.parse(value) });
    if (remembered.success && Date.parse(remembered.data.data.expiresAt) > Date.now()) {
      return remembered.data.data.device;
    }
    localStorage.removeItem(emailDeviceKey(email));
  } catch {
    // Private browsing and quota failures do not prevent requests for mail.
  }
}

async function rememberEmailDevice(token: string, email: string) {
  try {
    const response = await send(`/api${authRoutes.emailDevice}`, { method: "POST" }, token);
    if (!response.ok) return;
    const { data } = emailDeviceBodySchema.parse(await response.json());
    localStorage.setItem(emailDeviceKey(email), JSON.stringify(data));
  } catch {
    // This allowance is optional. A valid sign-in survives an unavailable endpoint or storage.
  }
}

export async function requestSignInEmail(email: string, signal: AbortSignal, captcha?: string) {
  const body = emailStartRequestSchema.parse({ email, captcha, device: knownEmailDevice(email) });
  return emailStartBodySchema.parse(await accountPost(signal)(authRoutes.emailStart, body)).data;
}

export function requestRecoveryEmail(email: string, signal: AbortSignal, captcha?: string) {
  return startPasswordRecovery(accountPost(signal), {
    email,
    captcha,
    device: knownEmailDevice(email),
  });
}

export async function signInEmail(proof: MailProof, verify: SecondStep, signal: AbortSignal) {
  const request = "code" in proof ? { ...proof, code: await bindMailCode(proof.code) } : proof;
  signal.throwIfAborted();
  // Once a request can mint a session, read the result even after navigation so it can be revoked.
  const result = await post(authRoutes.emailVerify, emailVerifyRequestSchema.parse(request));
  const session = await completeSignIn(result, verify);
  return active({ ...session, exportKeys: [] });
}

export async function verifyAddress(
  token: string,
  username: string,
  email: string,
  confirmation: AccountConfirmation,
  signal: AbortSignal
) {
  const body = emailChangeRequestSchema.parse({ email });
  await confirmAccount(token, username, confirmation, signal);
  emailChangeBodySchema.parse(await post(authRoutes.emailChange, body, token, signal));
}

export type AccountConfirmation = { password: string } | { code: string } | { securityKey: true };

async function confirmAccount(
  token: string,
  username: string,
  confirmation: AccountConfirmation,
  signal: AbortSignal
) {
  if ("password" in confirmation) {
    await confirmCurrentPassword(token, username, confirmation.password, signal);
  } else if ("code" in confirmation) {
    await post(authRoutes.mfaStepUp, mfaCodeRequestSchema.parse(confirmation), token, signal);
  } else {
    await securityKeyStepUp((path, init) => send(path, init ?? {}, token), signal);
  }
}

export async function removeAddress(
  token: string,
  username: string,
  confirmation: AccountConfirmation,
  signal: AbortSignal
) {
  await confirmAccount(token, username, confirmation, signal);
  const response = await send(`/api${authRoutes.email}`, { method: "DELETE", signal }, token);
  await check(response);
  return userBodySchema.parse(await response.json()).data;
}

export async function confirmCurrentPassword(
  token: string,
  username: string,
  password: string,
  signal: AbortSignal
) {
  const { proof } = await passwordProof(username, password, signal);
  await post(authRoutes.opaqueConfirm, opaqueConfirmRequestSchema.parse(proof), token, signal);
}

export async function changePassword(
  token: string,
  username: string,
  currentPassword: string,
  nextPassword: string,
  factor: string | undefined,
  signal: AbortSignal
) {
  const { passwordMinLength } = await readAccountSetup(signal);
  if (!newPasswordSchema(passwordMinLength).safeParse(nextPassword).success) {
    throw new AccountError(`Choose a password with at least ${passwordMinLength} characters.`);
  }
  const opaque = await import("@serenity-kit/opaque");
  await opaque.ready;
  const login = opaque.client.startLogin({ password: currentPassword });
  const registration = opaque.client.startRegistration({ password: nextPassword });
  const body = opaquePasswordStartRequestSchema.parse({
    credentialRequest: login.startLoginRequest,
    registrationRequest: registration.registrationRequest,
    device: localStorage.getItem(deviceKey(username)) ?? undefined,
  });
  const start = () => post(authRoutes.opaquePasswordStart, body, token, signal);
  const { data } = opaquePasswordStartBodySchema.parse(
    await start().catch(async (error: unknown) => {
      if (!(factor && error instanceof AccountError && error.code === "STEP_UP_REQUIRED"))
        throw error;
      await post(authRoutes.mfaStepUp, mfaCodeRequestSchema.parse({ code: factor }), token, signal);
      return start();
    })
  );
  const proof = opaque.client.finishLogin({
    clientLoginState: login.clientLoginState,
    loginResponse: data.credentialResponse,
    password: currentPassword,
  });
  if (!proof) throw new AccountError("The current password is incorrect.");
  const next = opaque.client.finishRegistration({
    clientRegistrationState: registration.clientRegistrationState,
    registrationResponse: data.registrationResponse,
    password: nextPassword,
  });
  const finish = opaquePasswordFinishRequestSchema.parse({
    change: data.change,
    credentialFinalization: proof.finishLoginRequest,
    serverProof: await bindToServer(location.origin, proof.sessionKey),
    registrationRecord: next.registrationRecord,
  });
  signal.throwIfAborted();
  // Read the result of the committed change even if the form closes.
  try {
    passwordSetBodySchema.parse(await post(authRoutes.opaquePasswordFinish, finish, token));
  } catch (error) {
    if (error instanceof AccountError && error.status && error.status < 500) throw error;
    throw new AccountError(
      "Could not confirm whether your password changed. Keep this tab open and try the new password in another browser. Have your recovery key ready if the other browser needs it.",
      "PASSWORD_CHANGE_UNCONFIRMED"
    );
  }
  return decode(next.exportKey);
}

export async function confirmAddress(token: string, entered: string, signal: AbortSignal) {
  const body = emailConfirmRequestSchema.parse({ code: await bindMailCode(entered) });
  const { data } = userBodySchema.parse(await post(authRoutes.emailConfirm, body, token, signal));
  if (data.email) void rememberEmailDevice(token, data.email);
  return data;
}
