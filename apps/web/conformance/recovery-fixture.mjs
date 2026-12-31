// Required Notice: Copyright Ajay Tripathi (https://github.com/atb00ker/template-rust-init)
// RustInit recovery conformance fixture, revision 1d85d006ac8446d41521b8cb84bec4d22b9119dd.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { authRoutes, bindToServer, codeForServer, errorResponseSchema } from "@rsauth/contracts";
import * as opaque from "@serenity-kit/opaque";
import { pbkdf2, solveChallenge } from "altcha/lib";

export function recoveryFixture(server, mailbox) {
  async function request(route, { method = "POST", body, token, status = 200 } = {}) {
    const headers = new Headers();
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const response = await fetch(`${server}/api${route}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    });
    const expected = Array.isArray(status) ? status : [status];
    const payload = response.headers.get("Content-Type")?.startsWith("application/json")
      ? await response.json()
      : undefined;
    if (!expected.includes(response.status)) {
      const error = errorResponseSchema.safeParse(payload);
      assert.fail(
        `${method} ${route} returned ${response.status}${error.success ? ` (${error.data.code})` : ""}`
      );
    }
    return payload;
  }

  async function captcha() {
    const challenge = await request(authRoutes.emailCaptcha, { method: "GET" });
    const solution = await solveChallenge({
      challenge,
      counterMode: "uint32",
      deriveKey: pbkdf2.deriveKey,
      timeout: 15_000,
    });
    assert.ok(solution, "ALTCHA did not answer the test deployment's challenge");
    return Buffer.from(JSON.stringify({ challenge, solution })).toString("base64");
  }

  async function startRecovery(email) {
    return request(authRoutes.passwordForgot, {
      body: { email, captcha: await captcha() },
      status: 202,
    });
  }

  async function register(username, password, setupToken) {
    await opaque.ready;
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({
      password,
    });
    const { data: start } = await request(authRoutes.opaqueRegisterStart, {
      body: { username, registrationRequest },
    });
    const { registrationRecord } = opaque.client.finishRegistration({
      clientRegistrationState,
      registrationResponse: start.registrationResponse,
      password,
    });
    const { data } = await request(authRoutes.opaqueRegisterFinish, {
      body: {
        registration: start.registration,
        registrationRecord,
        displayName: "Test Account",
        setupToken,
      },
      status: 201,
    });
    return data.token;
  }

  async function opaqueLogin(username, password) {
    await opaque.ready;
    const input = opaque.client.startLogin({ password });
    const { data: start } = await request(authRoutes.opaqueLoginStart, {
      body: { username, credentialRequest: input.startLoginRequest },
    });
    const login = opaque.client.finishLogin({
      clientLoginState: input.clientLoginState,
      loginResponse: start.credentialResponse,
      password,
    });
    if (!login) return null;
    return {
      body: {
        login: start.login,
        credentialFinalization: login.finishLoginRequest,
        serverProof: await bindToServer(server, login.sessionKey),
      },
      exportKey: login.exportKey,
    };
  }

  async function passwordProof(username, password) {
    return (await opaqueLogin(username, password))?.body ?? null;
  }

  async function passwordExportKey(username, password) {
    const key = (await opaqueLogin(username, password))?.exportKey;
    assert.ok(key, "OPAQUE did not return an export key");
    return Buffer.from(key, "base64url");
  }

  async function login(username, password, status = 200) {
    const body = await passwordProof(username, password);
    assert.ok(body, "OPAQUE rejected the sign-in proof");
    return (await request(authRoutes.opaqueLoginFinish, { body, status })).data;
  }

  async function mailboxMessages() {
    const response = await fetch(`${mailbox}/api/v1/messages`, {
      signal: AbortSignal.timeout(5_000),
    });
    assert.ok(response.ok, "the test mailbox list is unavailable");
    return (await response.json()).messages ?? [];
  }

  async function mailAfter(before, to, subject) {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const current = await mailboxMessages();
      const entry = current.find(
        (item) =>
          !before.has(item.ID) &&
          item.To.some((name) => name.Address === to) &&
          (!subject || item.Subject.includes(subject))
      );
      if (entry) {
        const response = await fetch(`${mailbox}/api/v1/message/${encodeURIComponent(entry.ID)}`, {
          signal: AbortSignal.timeout(5_000),
        });
        assert.ok(response.ok, "the test message is unavailable");
        return (await response.json()).Text;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("the expected test message was not delivered");
  }

  async function snapshot() {
    return new Set((await mailboxMessages()).map((message) => message.ID));
  }

  function codeFrom(message) {
    const code = message.match(/\b[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}\b/)?.[0];
    if (!code) throw new Error("the test message has no code");
    return code;
  }

  function linkFrom(message) {
    const link = message.match(/https?:\/\/[^\s<>]+#token=[A-Za-z0-9_-]+/)?.[0];
    if (!link) throw new Error("the test message has no link");
    return link;
  }

  async function confirmPassword(username, password, token) {
    await request(authRoutes.opaqueConfirm, {
      body: await passwordProof(username, password),
      token,
      status: 204,
    });
  }

  async function confirmEmail(username, password, token, email) {
    await confirmPassword(username, password, token);
    const before = await snapshot();
    await request(authRoutes.emailChange, { body: { email }, token, status: 202 });
    const code = await codeForServer(server, codeFrom(await mailAfter(before, email)));
    assert.ok(code, "the address confirmation mail does not bind to the test server");
    await request(authRoutes.emailConfirm, { body: { code }, token });
  }

  async function enrollAuthenticator(username, password, token) {
    await confirmPassword(username, password, token);
    const { data } = await request(authRoutes.totpBegin, { body: {}, token });
    const slot = Math.floor(Date.now() / 30_000);
    await request(authRoutes.totpConfirm, {
      body: { code: totp(data.secret, slot - 1) },
      token,
      status: 204,
    });
    const response = await request(authRoutes.recoveryCodes, {
      body: { code: totp(data.secret, slot) },
      token,
    });
    return response.data.codes;
  }

  return {
    request,
    captcha,
    startRecovery,
    register,
    passwordProof,
    passwordExportKey,
    login,
    snapshot,
    mailAfter,
    codeFrom,
    linkFrom,
    confirmEmail,
    enrollAuthenticator,
  };
}

// RFC 6238 test authenticator for the disposable account's enrolled secret.
export function totp(secret, slot) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bits = Array.from(secret, (character) =>
    alphabet.indexOf(character).toString(2).padStart(5, "0")
  ).join("");
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(slot));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
