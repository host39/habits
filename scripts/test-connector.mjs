import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { LLMock } from "@copilotkit/aimock";
import { auth } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

// The only browser credential stays in Habits. The test app receives a code on
// its own loopback callback, then uses the SDK's PKCE verifier to redeem it.
async function authorize(browser, serverUrl, password, decision = "allow") {
  const redirectUrl = "http://127.0.0.1:49112/callback";
  const state = randomBytes(24).toString("base64url");
  let client, verifier, tokens, start;
  const provider = {
    redirectUrl,
    state: () => state,
    clientMetadata: {
      redirect_uris: [redirectUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code"],
      response_types: ["code"],
    },
    clientInformation: () => client,
    saveClientInformation: (value) => {
      client = value;
    },
    codeVerifier: () => verifier,
    saveCodeVerifier: (value) => {
      verifier = value;
    },
    tokens: () => tokens,
    saveTokens: (value) => {
      tokens = value;
    },
    redirectToAuthorization: (url) => {
      start = url;
    },
  };
  assert.equal(await auth(provider, { serverUrl }), "REDIRECT");
  assert.equal(start.origin, serverUrl.origin);
  assert.equal(start.searchParams.get("code_challenge_method"), "S256");
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.route(`${redirectUrl}**`, (route) => route.fulfill({ body: "Connected" }));
  await page.goto(start.href);
  await page.locator('input[name="username"]').fill("test_admin");
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign In", exact: true }).click();
  await page.getByText(new URL(redirectUrl).origin, { exact: true }).waitFor();
  const action = decision === "cancel" ? "Cancel" : "Allow Read-Only Access";
  await page.getByRole("button", { name: action, exact: true }).click();
  if (decision === "device-only") {
    await page
      .getByRole("alert")
      .filter({ hasText: "Only your devices can open this account" })
      .waitFor();
    await page.close();
    return;
  }
  await page.waitForURL(`${redirectUrl}**`);
  const query = new URL(page.url()).searchParams;
  await page.close();
  assert.equal(query.get("state"), state);
  assert.equal(query.get("iss"), serverUrl.origin);
  if (decision === "cancel") {
    assert.deepEqual([...query.keys()].sort(), ["error", "iss", "state"]);
    assert.equal(query.get("error"), "access_denied");
    return;
  }
  assert.deepEqual([...query.keys()].sort(), ["code", "iss", "state"]);
  const authorizationCode = query.get("code");
  assert.equal(await auth(provider, { serverUrl, authorizationCode }), "AUTHORIZED");
  assert.equal(tokens.scope, "habits.read");
  assert.equal(tokens.token_type.toLowerCase(), "bearer");
  const used = await fetch(new URL("/api/oauth/token", serverUrl), {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: authorizationCode,
      client_id: client.client_id,
      redirect_uri: redirectUrl,
      code_verifier: verifier,
      resource: serverUrl.href,
    }),
  });
  assert.equal(used.status, 400);
  assert.equal((await used.json()).error, "invalid_grant");
  return tokens.access_token;
}

// Fixed Chat Completions replies. Only the model is simulated; the client calls
// the running Habits server and feeds its real result into the second turn.
async function modelRoundTrip(client, tools) {
  const model = new LLMock({ host: "127.0.0.1", port: 4010 });
  model.addFixturesFromJSON([
    {
      match: { toolResultContains: '"name":"Exercise"' },
      response: { content: "Found Exercise." },
    },
    {
      match: { userMessage: "Find my exercise habit." },
      response: { toolCalls: [{ name: "search_habits", arguments: { query: "Exercise" } }] },
    },
  ]);
  const messages = [{ role: "user", content: "Find my exercise habit." }];
  async function reply() {
    const response = await fetch(`${model.baseUrl}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "fixture",
        messages,
        tools: tools.map(({ name, inputSchema }) => ({
          type: "function",
          function: { name, parameters: inputSchema },
        })),
      }),
    });
    assert(response.ok);
    return (await response.json()).choices[0].message;
  }
  await model.start();
  try {
    const first = await reply();
    const [call] = first.tool_calls;
    assert.equal(call.function.name, "search_habits");
    const result = await client.callTool({
      name: call.function.name,
      arguments: JSON.parse(call.function.arguments),
    });
    const content = result.content[0].text;
    messages.push(first, { role: "tool", tool_call_id: call.id, content });
    assert.equal((await reply()).content, "Found Exercise.");
    return JSON.parse(content)[0].id;
  } finally {
    await model.stop();
  }
}

export async function connect(browser, address, password) {
  const serverUrl = new URL("/api/v1/mcp", address);
  await authorize(browser, serverUrl, password, "cancel");
  const token = await authorize(browser, serverUrl, password);
  const headers = { authorization: `Bearer ${token}` };
  const client = new Client({ name: "habits-test", version: "1" });
  await client.connect(new StreamableHTTPClientTransport(serverUrl, { requestInit: { headers } }));
  const { tools } = await client.listTools();
  assert.deepEqual(
    tools.map((tool) => tool.name),
    ["search_habits", "habit_summary"]
  );
  for (const tool of tools) assert.equal(tool.annotations.readOnlyHint, true);
  const id = await modelRoundTrip(client, tools);
  const summary = await client.callTool({
    name: "habit_summary",
    arguments: { id, day: "2026-01-01" },
  });
  assert.equal(JSON.parse(summary.content[0].text).totalCompletions, 1);

  for (const [method, path] of [
    ["POST", "/api/auth/vault/open"],
    ["POST", "/api/v1/sync"],
    ["GET", "/api/auth/me"],
    ["GET", "/api/admin/users"],
    ["GET", "/api/auth/tokens"],
    ["POST", "/api/v1/oauth/authorize"],
  ]) {
    const response = await fetch(new URL(path, address), { method, headers });
    assert.equal(response.status, 401, path);
  }
  const search = () => client.callTool({ name: "search_habits", arguments: { query: "Exercise" } });
  return {
    async check() {
      assert.match((await search()).content[0].text, /Exercise/);
    },
    async blocked() {
      await assert.rejects(search, /This account cannot be opened by the server/);
      await authorize(browser, serverUrl, password, "device-only");
    },
    async revoked() {
      await assert.rejects(search, (error) => error.code === 401);
      await client.close();
    },
  };
}
