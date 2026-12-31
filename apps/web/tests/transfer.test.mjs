import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import "fake-indexeddb/auto";
import { module } from "./support.mjs";

const crypto = await import("@rsauth/vault");
await crypto.loadVault(module("rsauth_vault_wasm"));
const { inspectScan } = await import("@web/habits/transfer");
const { vault } = await import("@web/habits/vault");

async function devices(t, pending = false) {
  const id = randomUUID();
  globalThis.location = { origin: "https://habits.example" };
  const storage = new Map();
  const events = [];
  globalThis.localStorage = {
    getItem: (name) => storage.get(name) ?? null,
    setItem: (name, value) => {
      events.push("remember");
      storage.set(name, value);
    },
  };
  const key = crypto.generateKeys();
  const recovery = crypto.newRecoveryKey();
  const slot = crypto.recoverySlot(key, crypto.newSlotId(), "Recovery", recovery);
  const created = crypto.createVault(key, crypto.generateIdentity(id), [slot], null, 1);
  const time = new Date().toISOString();
  const { scheme, kid, verifier, epoch, seal } = created;
  const header = {
    scheme,
    kid,
    verifier,
    epoch,
    seal,
    createdAt: time,
    updatedAt: time,
    slots: [{ ...slot, stale: false, createdAt: time, updatedAt: time }],
  };
  let offer;
  let sealed = null;
  const requests = [];
  const response = (data) => Response.json({ data });
  const empty = () => new Response(null, { status: 204 });
  const account = {
    id,
    typedUsername: id,
    exportKeys: [],
    async request(path, init) {
      if (path === "/api/auth/vault") return response(header);
      if (path === "/api/auth/vault/retired") return Response.json({ items: [] });
      assert.equal(init.method, "POST");
      assert.equal(init.signal.aborted, false);
      requests.push(init.body);
      const body = JSON.parse(init.body);
      switch (path) {
        case "/api/auth/vault/transfer":
          if (pending && !offer) {
            offer = body;
            return Response.json(
              { code: "VAULT_TRANSFER_PENDING", error: "Wait", details: { retryAfterSecs: 8 } },
              { status: 409 }
            );
          }
          offer = body;
          return empty();
        case "/api/auth/vault/transfer/offer":
          assert.deepEqual(body, { requestId: offer.requestId });
          return response(offer);
        case "/api/auth/vault/transfer/approve":
          assert.deepEqual(Object.keys(body).sort(), ["proof", "requestId", "sealed"]);
          sealed = body.sealed;
          return empty();
        case "/api/auth/vault/transfer/collect":
          assert.deepEqual(body, { requestId: offer.requestId });
          return response({ sealed });
        default:
          assert.fail("Unexpected request.");
      }
    },
  };
  const receiving = vault(account);
  const approving = vault(account);
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
    receiving.close();
    approving.close();
  });
  assert.equal(await receiving.follow(), "locked");
  assert.equal(await approving.follow(), "locked");
  await approving.unlock({ recovery });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown = Promise.withResolvers();
  const waiting = Promise.withResolvers();
  events.length = 0;
  const received = receiving.receiveTransfer((progress) => {
    if (progress === "finishing") events.push(progress);
    else if ("qr" in progress) shown.resolve(progress);
    else waiting.resolve(progress);
  }, controller.signal);
  if (pending) {
    const start = Date.now();
    const { waitUntil } = await Promise.race([waiting.promise, received]);
    assert.ok(waitUntil >= start + 8000);
    t.mock.timers.tick(7999);
    assert.equal(requests.length, 1);
    t.mock.timers.tick(1);
  }
  const { qr } = await Promise.race([shown.promise, received]);
  return {
    account,
    controller,
    qr,
    receiving,
    approving,
    requests,
    storage,
    received,
    header,
    events,
  };
}

test("the QR stays on the devices and only an approved reply unlocks the waiting vault", async (t) => {
  const { account, controller, qr, receiving, approving, requests, storage, received, events } =
    await devices(t);
  t.mock.timers.tick(2999);
  assert.equal(requests.length, 1);
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, 2);
  assert.equal(receiving.status, "locked");
  const scan = await inspectScan(account, crypto, qr, controller.signal);
  assert.equal(requests.length, 3);
  await approving.approveTransfer(scan, controller.signal);
  t.mock.timers.tick(3000);
  t.mock.timers.reset();
  await received;
  assert.deepEqual(events.slice(0, 2), ["finishing", "remember"]);
  assert.equal(receiving.status, "unlocked");
  assert.equal(receiving.kid, approving.kid);
  assert.equal(requests.length, 5);
  const secret = qr.split(".").at(-1);
  for (const value of [...requests, ...storage.values()])
    assert.equal(value.includes(secret), false);
});

test("cancelling a transfer stops polling and keeps the device locked", async (t) => {
  const { controller, requests, receiving, received } = await devices(t);
  controller.abort();
  await assert.rejects(received, { name: "AbortError" });
  t.mock.timers.tick(30_000);
  assert.equal(requests.length, 1);
  assert.equal(receiving.status, "locked");
});

test("a mismatched account or a changed vault cannot approve the scan", async (t) => {
  const { account, controller, qr, approving, requests, received, header } = await devices(t);
  const { signal } = controller;
  await assert.rejects(inspectScan(account, crypto, "invalid", signal), /Scan the QR code/);
  assert.equal(requests.length, 1);
  await assert.rejects(
    inspectScan({ ...account, id: randomUUID() }, crypto, qr, signal),
    /same Habits account/
  );
  const scan = await inspectScan(account, crypto, qr, signal);
  header.epoch++;
  await assert.rejects(approving.approveTransfer(scan, signal), /Encryption changed/);
  assert.equal(requests.length, 3);
  controller.abort();
  await assert.rejects(received, { name: "AbortError" });
});

test("after another session's wait the new offer gets its own deadline and expires locked", async (t) => {
  const { receiving, requests, received } = await devices(t, true);
  assert.equal(requests.length, 2);
  const first = JSON.parse(requests[0]);
  const second = JSON.parse(requests[1]);
  assert.notEqual(first.requestId, second.requestId);
  t.mock.method(Date, "now", () => second.expiresAt * 1000);
  t.mock.timers.tick(3000);
  await assert.rejects(received, /expired/);
  assert.equal(receiving.status, "locked");
  assert.equal(requests.length, 2);
});

test("cancelling after collection but before the last header check writes no key", async (t) => {
  const { account, controller, qr, receiving, approving, events, received } = await devices(t);
  const scan = await inspectScan(account, crypto, qr, controller.signal);
  await approving.approveTransfer(scan, controller.signal);
  const request = account.request;
  account.request = async (path, init) => {
    const response = await request(path, init);
    if (path === "/api/auth/vault") controller.abort();
    return response;
  };
  t.mock.timers.tick(3000);
  await assert.rejects(received, { name: "AbortError" });
  assert.deepEqual(events, []);
  assert.equal(receiving.status, "locked");
});
