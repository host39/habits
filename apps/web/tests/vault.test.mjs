import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { syncRequestSchema } from "@habits/contracts";
import "fake-indexeddb/auto";
import { module } from "./support.mjs";

const cryptoVault = await import("@rsauth/vault");
await cryptoVault.loadVault(module("rsauth_vault_wasm"));
const { forgetKept } = await import("@rsauth/vault/kept");
const { hosted, Locked } = await import("@web/habits/hosted");
const { recordDomain, vault } = await import("@web/habits/vault");
const { record } = await import("@web/habits/model");

const day = "2024-02-29";
const time = "2026-01-01T00:00:00Z";
const habit = {
  id: "walk",
  name: "Secret walk",
  group: "Health",
  archived: false,
  schedules: [
    { starts: day, cadence: "daily", days: [], target: 1, perDay: 2, rule: "FREQ=DAILY" },
  ],
  completions: [],
};
const json = (data, status = 200) => Response.json(data, { status });
const details = (data) => json({ data });
const refusal = (code) => json({ error: code, code }, 404);

function fixture() {
  const id = randomUUID();
  const origin = `https://${id}.example.test`;
  globalThis.location = { origin };
  const storage = new Map();
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const key = cryptoVault.generateKeys();
  const identity = cryptoVault.generateIdentity(id);
  const recovery = cryptoVault.newRecoveryKey();
  const password = new Uint8Array(randomBytes(64));
  const slots = [
    cryptoVault.recoverySlot(key, cryptoVault.newSlotId(), "Recovery Key", recovery),
    cryptoVault.passwordSlot(key, cryptoVault.newSlotId(), "Password", password),
  ];
  const makeHeader = (body) => ({
    ...body,
    createdAt: time,
    updatedAt: time,
    slots: body.slots.map((slot) => ({ ...slot, stale: false, createdAt: time, updatedAt: time })),
  });
  const launched = cryptoVault.createVault(key, identity, slots, null, 2);
  const initial = makeHeader(launched);
  let header = initial;
  let sharing = { ...launched.sharing, revision: launched.sharing.revision + 1 };
  let retired = [];
  let members = [];
  let seq = 0;
  let breakSave = false;
  const rows = new Map();
  const sent = [];
  const devices = [];
  const illegal = [];
  function put(kind, id, data) {
    rows.set(kind + id, { kind, id, data, seq: ++seq, updatedAt: seq });
  }
  function sync(body) {
    const { cursor, push } = syncRequestSchema.parse(body);
    sent.push(...push);
    const accepted = [];
    const rejected = [];
    const written = new Set();
    for (const { kind, id, base, data } of push) {
      const current = rows.get(kind + id);
      if (current && current.seq !== base) {
        const { data, seq, updatedAt } = current;
        rejected.push({ kind, id, reason: "conflict", current: { data, seq, updatedAt } });
        continue;
      }
      put(kind, id, data);
      written.add(kind + id);
      accepted.push({ kind, id, seq });
    }
    const pull = [...rows.values()]
      .filter((entry) => entry.seq > cursor && !written.has(entry.kind + entry.id))
      .sort((a, b) => a.seq - b.seq);
    if (breakSave && push.length) {
      breakSave = false;
      throw new TypeError("Connection lost after storage");
    }
    return json({ accepted, rejected, pull, cursor: seq, more: false });
  }
  const account = {
    id,
    username: "test",
    typedUsername: "test",
    exportKeys: [],
    async request(path, { method, body }) {
      switch (path) {
        case "/api/auth/vault/retired":
          return json({ items: retired, total: retired.length });
        case "/api/auth/sharing":
          return details(sharing);
        case "/api/auth/sharing/groups":
          return json({ items: members, total: members.length });
        case "/api/auth/vault":
          assert.equal(method, "GET");
          return header ? details(header) : refusal("VAULT_MISSING");
        case "/api/auth/vault/rotate": {
          const now = JSON.parse(body);
          retired = [
            ...retired,
            {
              kid: header.kid,
              epoch: header.epoch,
              seal: now.retiredSeal,
              wrap: now.retiredWrap,
              nextKid: now.kid,
              retiredAt: time,
            },
          ];
          header = makeHeader({ scheme: header.scheme, ...now, epoch: header.epoch + 1 });
          sharing = { ...now.sharing, revision: sharing.revision + 1 };
          return details(header);
        }
        case "/api/v1/sync":
          return sync(JSON.parse(body));
        default:
          illegal.push(path);
          throw new Error("Unexpected route");
      }
    },
  };
  function client(exportKeys = [], end = () => undefined) {
    const lock = vault({ ...account, exportKeys, end });
    devices.push(lock);
    return { lock, store: hosted(account, lock) };
  }
  async function close() {
    for (const lock of devices) lock.close();
    await forgetKept(origin);
  }
  return {
    key,
    recovery,
    password,
    client,
    close,
    put,
    rows,
    sent,
    illegal,
    conceal() {
      header = null;
    },
    rollback() {
      header = { ...initial, epoch: 1 };
    },
    startOver() {
      retired = [{ kid: header.kid, epoch: header.epoch, retiredAt: time }];
      header = null;
      rows.clear();
    },
    extraMember() {
      members = [{ id: "unexpected", kid: "group-key", epoch: 1, manager: true, accepted: true }];
    },
    failSave() {
      breakSave = true;
    },
  };
}

async function filled(t) {
  const backend = fixture();
  t.after(backend.close);
  const { lock, store } = backend.client([backend.password]);
  const start = await store.load();
  const saved = await store.save(start.habits, [habit]);
  return { backend, lock, store, saved };
}

test("password and recovery open the same ciphertext and a reload keeps the key", async (t) => {
  const { backend, lock, store, saved } = await filled(t);
  const completed = record(saved.habits[0], day, day);
  await store.save(saved.habits, [completed]);
  assert.doesNotMatch(JSON.stringify([...backend.rows.values()]), /Secret walk|2024-02|FREQ/);
  lock.close();
  assert.equal((await backend.client().store.load()).habits[0].completions.length, 1);
  await forgetKept(globalThis.location.origin);
  const second = backend.client();
  await assert.rejects(second.store.load(), Locked);
  const result = await second.store.secure(() =>
    second.lock.unlock({ recovery: backend.recovery })
  );
  assert.deepEqual(result.habits, [completed]);
});

test("ending a kept sign-in drops an active tab's keys and prevents reopening", {
  timeout: 5000,
}, async (t) => {
  const { backend } = await filled(t);
  const ended = Promise.withResolvers();
  const peer = backend.client([], ended.resolve);
  assert.equal((await peer.store.load()).habits[0].name, habit.name);
  await forgetKept(globalThis.location.origin);
  await ended.promise;
  assert.equal(peer.lock.kid, null);
  assert.throws(() => peer.lock.open("habits", habit.id, backend.rows.get("habitswalk").data));
  await assert.rejects(peer.store.load(), /Sign in again/);
});

test("plaintext, moved envelopes and envelopes under unknown keys are never displayed", async (t) => {
  const { backend, store } = await filled(t);
  const original = backend.rows.get("habitswalk").data;
  backend.put("habits", "moved", original);
  backend.put("habits", "unknown", { ...original, kid: "unknown-key" });
  const loaded = await store.load();
  assert.deepEqual(loaded.habits, [habit]);
  assert.equal(loaded.unreadable, 2);
  backend.put("habits", habit.id, habit);
  const before = backend.sent.length;
  await assert.rejects(store.load());
  assert.equal(backend.sent.length, before);
});

test("a server that says encryption is off or returns an older vault gets no writes", async (t) => {
  const { backend, lock, store, saved } = await filled(t);
  const before = backend.sent.length;
  backend.rollback();
  await assert.rejects(store.save(saved.habits, [record(saved.habits[0], day, day)]), Locked);
  assert.equal(lock.status, "unproven");
  backend.conceal();
  await assert.rejects(backend.client().store.load(), Locked);
  assert.equal(backend.sent.length, before);
  assert(!backend.illegal.length);
});

test("a known start-over drops access to the previous account records", async (t) => {
  const { backend, lock, store } = await filled(t);
  backend.startOver();
  await assert.rejects(store.load(), Locked);
  assert.equal(lock.status, "started_over");
  assert.equal(lock.kid, null);
});

test("unexpected sharing memberships prevent key rotation", async (t) => {
  const { backend, lock, store } = await filled(t);
  backend.extraMember();
  const before = lock.kid;
  await assert.rejects(
    store.secure(() => lock.rotate(cryptoVault.newRecoveryKey(), false)),
    { code: "TAMPERED" }
  );
  assert.equal(lock.kid, before);
  assert.equal((await store.load()).habits[0].name, habit.name);
});

test("an interrupted sync resumes resealing records after rotating", async (t) => {
  const { backend, lock, store } = await filled(t);
  const before = lock.kid;
  const recovery = cryptoVault.newRecoveryKey();
  backend.failSave();
  await assert.rejects(
    store.secure(() => lock.rotate(recovery, false)),
    /Connection lost after storage/
  );
  assert.equal(lock.reencrypting, true);
  lock.close();
  await forgetKept(globalThis.location.origin);
  const next = backend.client();
  await assert.rejects(next.store.load(), Locked);
  const loaded = await next.store.secure(() => next.lock.unlock({ recovery }));
  assert.deepEqual(loaded.habits, [habit]);
  assert.notEqual(next.lock.kid, before);
  assert.equal(backend.rows.get("habitswalk").data.kid, next.lock.kid);
  assert.equal(next.lock.reencrypting, false);
});

test("a completed rotation refuses old-key changes after reopening the browser", async (t) => {
  const { backend, lock, store } = await filled(t);
  const original = lock.open("habits", habit.id, backend.rows.get("habitswalk").data);
  const recovery = cryptoVault.newRecoveryKey();
  await store.secure(() => lock.rotate(recovery, false));
  assert.deepEqual((await store.load()).habits, [habit]);
  assert.equal(backend.rows.get("habitswalk").data.kid, lock.kid);
  lock.close();
  await forgetKept(globalThis.location.origin);

  for (const data of [
    { ...original, name: "Changed after rotation" },
    { ...original, id: "extra", name: "Added after rotation" },
  ]) {
    backend.put(
      "habits",
      data.id,
      cryptoVault.sealValue(backend.key, recordDomain, "habits", data.id, data)
    );
  }
  const before = backend.sent.length;
  const reopened = backend.client();
  await assert.rejects(reopened.store.load(), Locked);
  const loaded = await reopened.store.secure(() => reopened.lock.unlock({ recovery }));
  assert.deepEqual(loaded.habits, []);
  assert.equal(loaded.unreadable, 2);
  assert.equal(loaded.refused, 2);
  assert.equal(backend.sent.length, before);

  const rotated = await reopened.store.secure(() =>
    reopened.lock.rotate(cryptoVault.newRecoveryKey(), false)
  );
  assert.deepEqual(rotated.habits, []);
  assert.equal(rotated.refused, 2);
  assert.equal(backend.sent.length, before);
});

test("reload finds a committed change once after a connection fails", async (t) => {
  const { backend, store, saved } = await filled(t);
  const next = [record(saved.habits[0], day, day)];
  backend.failSave();
  await assert.rejects(store.save(saved.habits, next));
  const recovered = await store.load();
  assert.equal(recovered.habits[0].completions.length, 1);
  const retried = await store.save(saved.habits, next);
  assert(retried.rejected);
  assert.equal(retried.habits[0].completions.length, 1);
});
