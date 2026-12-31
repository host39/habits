import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { syncRequestSchema } from "@habits/contracts";
import { IDBFactory } from "fake-indexeddb";
import "fake-indexeddb/auto";
import { module } from "./support.mjs";

const {
  changeVaultRequestSchema,
  createVaultRequestSchema,
  openVaultRequestSchema,
  rotateVaultRequestSchema,
} = await import("@rsauth/contracts");
const { cache } = await import("@web/habits/cache");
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

function serverKey() {
  const device = new cryptoVault.DeviceKey();
  try {
    return device.publicKey();
  } finally {
    device.free();
  }
}

function fixture(t, access = "end_to_end", sharedOrigin, endToEndByDefault = false) {
  const id = randomUUID();
  const origin = sharedOrigin ?? `https://${id}.example.test`;
  globalThis.location = { origin };
  if (!sharedOrigin) {
    const storage = new Map();
    globalThis.localStorage = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    };
  }
  const key = cryptoVault.generateKeys();
  const identity = cryptoVault.generateIdentity(id);
  const recovery = cryptoVault.newRecoveryKey();
  const password = new Uint8Array(randomBytes(64));
  const slots = [
    cryptoVault.recoverySlot(key, cryptoVault.newSlotId(), "Recovery Key", recovery),
    cryptoVault.passwordSlot(
      key,
      cryptoVault.newSlotId(),
      "Password",
      Buffer.from(password).toString("base64url")
    ),
  ];
  const makeHeader = ({ scheme, kid, verifier, epoch, seal, slots }) => ({
    scheme,
    kid,
    verifier,
    epoch,
    seal,
    createdAt: time,
    updatedAt: time,
    slots: slots.map((slot) => ({ stale: false, ...slot, createdAt: time, updatedAt: time })),
  });
  const launched =
    access === "server"
      ? cryptoVault.createVault(key, identity, [], serverKey(), 2)
      : cryptoVault.createVault(key, identity, slots, null, 2);
  const initial = makeHeader(launched);
  let header = initial;
  const sharingHistory = randomUUID();
  let sharing = { ...launched.sharing, revision: launched.sharing.revision + 1 };
  let retired = [];
  let seq = 0;
  let breakSave = false;
  let intercept;
  const requests = [];
  const cursors = [];
  const rows = new Map();
  const sent = [];
  const devices = [];
  const illegal = [];
  function put(kind, id, data) {
    rows.set(kind + id, { kind, id, data, seq: ++seq, updatedAt: seq });
  }
  function sync(body) {
    const { cursor, push } = syncRequestSchema.parse(body);
    cursors.push(cursor);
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
  function respond(path, { method, body }) {
    switch (path) {
      case "/api/auth/setup":
        return details({
          needsSetup: false,
          registration: "off",
          methods: ["password"],
          passwordMinLength: 15,
          passwordRecovery: false,
          emailCaptcha: false,
          administratorPasswordEnrollment: true,
          administratorMfaReset: false,
          endToEndByDefault,
          accessTokenChoice: false,
        });
      case "/api/auth/vault/next":
        return details({ epoch: 1 });
      case "/api/auth/vault/server":
        return details({ publicKey: serverKey() });
      case "/api/auth/vault/open":
        assert.equal(method, "POST");
        openVaultRequestSchema.parse(JSON.parse(body));
        assert(header.slots.some(({ kind }) => kind === "server"));
        return details({ kid: header.kid, sealed: "server-reply" });
      case "/api/auth/vault/retired":
        return json({ items: retired });
      case "/api/auth/sharing":
        return details(sharing);
      case "/api/auth/sharing/groups":
        return details({
          history: sharingHistory,
          kid: sharing.kid,
          position: 0,
          revision: sharing.revision,
          more: false,
          groups: [],
          gone: [],
        });
      case "/api/auth/vault":
        if (method === "POST") {
          assert.equal(header, null);
          const created = createVaultRequestSchema.parse(JSON.parse(body));
          header = makeHeader(created);
          sharing = { ...created.sharing, revision: 1 };
          return details(header);
        }
        if (method === "PATCH") {
          const {
            epoch,
            seal,
            add = [],
            replace = [],
            remove = [],
          } = changeVaultRequestSchema.parse(JSON.parse(body));
          assert.equal(epoch, header.epoch);
          const gone = new Set([...remove, ...replace.map(({ id }) => id)]);
          const kept = header.slots.filter(({ id }) => !gone.has(id));
          header = makeHeader({
            ...header,
            seal,
            epoch: epoch + 1,
            slots: [...kept, ...replace, ...add],
          });
          return details(header);
        }
        assert.equal(method, "GET");
        return header ? details(header) : refusal("VAULT_MISSING");
      case "/api/auth/vault/rotate": {
        const now = rotateVaultRequestSchema.parse(JSON.parse(body));
        assert.equal(now.epoch, header.epoch);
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
  }
  const account = {
    id,
    username: sharedOrigin ? id : "test",
    typedUsername: sharedOrigin ? id : "test",
    exportKeys: [],
    async request(path, init) {
      requests.push(path);
      const send = (request = init) => respond(path, request);
      return intercept ? intercept(path, init, send) : send();
    },
  };
  function client(exportKeys = [], end = () => undefined) {
    const lock = vault({ ...account, exportKeys, end });
    devices.push(lock);
    return { lock, store: hosted(account, lock) };
  }
  async function close() {
    for (const lock of devices) lock.close();
    await forgetKept(origin, id);
  }
  t.after(close);
  return {
    id,
    key,
    requests,
    cursors,
    intercept(handler) {
      intercept = handler;
    },
    restore(backup) {
      rows.clear();
      for (const [key, row] of backup) rows.set(key, row);
      seq = Math.max(0, ...[...rows.values()].map(({ seq }) => seq));
    },
    markPasswordStale() {
      cryptoVault.findPasswordSlot(header).stale = true;
    },
    recovery,
    password,
    client,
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
    failSave() {
      breakSave = true;
    },
  };
}

async function filled(t) {
  const backend = fixture(t);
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
  await forgetKept(globalThis.location.origin, backend.id);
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
  await forgetKept(globalThis.location.origin, backend.id);
  await ended.promise;
  assert.equal(peer.lock.kid, null);
  assert.throws(() => peer.lock.open("habits", habit.id, backend.rows.get("habitswalk").data));
  await assert.rejects(peer.store.load(), /Sign in again/);
});

test("forgetting one hosted account leaves the other account unlocked", async (t) => {
  const first = await filled(t);
  const { origin } = globalThis.location;
  const second = fixture(t, "end_to_end", origin);
  const { store } = second.client([second.password]);
  const start = await store.load();
  await store.save(start.habits, [habit]);
  assert.deepEqual((await first.backend.client().store.load()).habits, [habit]);

  await forgetKept(origin, first.backend.id);

  await assert.rejects(first.backend.client().store.load(), Locked);
  assert.deepEqual((await second.client().store.load()).habits, [habit]);
});

function idbResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

test("a superseded kept-key database cannot unlock an account without recovery", async (t) => {
  const { backend, lock } = await filled(t);
  lock.close();
  const { origin } = globalThis.location;
  const current = await idbResult(indexedDB.open("rsauth-kept", 1));
  const kept = await idbResult(
    current.transaction("kept").objectStore("kept").get([origin, backend.id])
  );
  current.close();
  assert.ok(kept?.sealed);

  // The provider's version 1 schema stored the same envelope under the server origin alone.
  const previous = globalThis.indexedDB;
  globalThis.indexedDB = new IDBFactory();
  try {
    const open = indexedDB.open("rsauth", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("kept").put(kept, origin);
    const legacy = await idbResult(open);
    legacy.close();
    const reopened = backend.client();
    await assert.rejects(reopened.store.load(), Locked);
    assert.equal(reopened.lock.status, "locked");
    const result = await reopened.store.secure(() =>
      reopened.lock.unlock({ recovery: backend.recovery })
    );
    assert.deepEqual(result.habits, [habit]);
    reopened.lock.close();
  } finally {
    globalThis.indexedDB = previous;
  }
});

test("end-to-end by default waits for recovery confirmation before writing a vault or records", async (t) => {
  const backend = fixture(t, "end_to_end", undefined, true);
  backend.conceal();
  const { lock, store } = backend.client();
  await assert.rejects(store.load(), Locked);
  assert.equal(lock.status, "needs_recovery_key");
  assert.equal(backend.requests.filter((path) => path === "/api/auth/vault").length, 1);
  assert(!backend.requests.includes("/api/auth/vault/server"));
  assert.equal(backend.sent.length, 0);
  await store.secure(() => lock.createWithRecovery(backend.recovery));
  assert.equal(lock.access, "end_to_end");
  assert.deepEqual(
    lock.slots.map(({ kind }) => kind),
    ["recovery_key"]
  );
  const saved = await store.save([], [habit]);
  assert.deepEqual(saved.habits, [habit]);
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
  assert.deepEqual(await cache(backend.id).load(), []);
});

test("unexpected sharing memberships prevent key rotation", async (t) => {
  const { backend, lock, store } = await filled(t);
  const member = { id: randomUUID(), headers: [], past: [], members: [], accepted: true };
  const before = lock.kid;
  for (const page of [{ groups: [member] }, { more: true }]) {
    backend.intercept(async (path, _init, send) => {
      const response = send();
      if (path !== "/api/auth/sharing/groups") return response;
      const { data } = await response.json();
      return details({ ...data, ...page });
    });
    await assert.rejects(
      store.secure(() => lock.rotate(cryptoVault.newRecoveryKey(), false)),
      { code: "TAMPERED" }
    );
    assert.equal(lock.kid, before);
    assert(!backend.requests.includes("/api/auth/vault/rotate"));
  }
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
  await forgetKept(globalThis.location.origin, backend.id);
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
  await forgetKept(globalThis.location.origin, backend.id);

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

test("the first sign-in recovers a default server vault after a lost creation reply", async (t) => {
  const backend = fixture(t);
  backend.conceal();
  backend.intercept((path, { method }, send) => {
    const reply = send();
    if (path === "/api/auth/vault" && method === "POST") throw new TypeError("Reply lost");
    return reply;
  });
  const { lock, store } = backend.client();
  await store.load();
  assert.equal(lock.access, "server");
  assert.deepEqual(
    lock.slots.map(({ kind }) => kind),
    ["server"]
  );
  assert(!backend.requests.includes("/api/auth/vault/open"));
  assert.equal((await store.save([], [habit])).rejected, false);
  assert.equal(backend.rows.get("habitswalk").data.kid, lock.kid);
});

test("a server open reply must name the requested key before it can be opened", async (t) => {
  const backend = fixture(t, "server");
  // The browser package has no server implementation. Stub only the device's
  // handoff of the fixture key, keeping standing and record operations real.
  const opened = t.mock.method(
    cryptoVault.DeviceKey.prototype,
    "open",
    (_memory, header, account, sealed) => {
      assert.equal(header.kid, cryptoVault.keyId(backend.key));
      assert.equal(account, backend.id);
      assert.equal(sealed, "server-reply");
      return backend.key;
    }
  );
  backend.intercept(async (path, _init, send) => {
    const reply = send();
    if (path !== "/api/auth/vault/open") return reply;
    const { data } = await reply.json();
    return details({ ...data, kid: "different" });
  });
  const { lock, store } = backend.client();
  await assert.rejects(store.load(), { status: "unproven" });
  assert.equal(opened.mock.callCount(), 0);
  assert.equal(backend.cursors.length, 0);
  backend.intercept(null);
  // A matching id alone isn't enough if the handed-off key cannot open this vault.
  opened.mock.mockImplementationOnce(() => cryptoVault.generateKeys());
  await assert.rejects(store.load(), { status: "unproven" });
  assert.equal(opened.mock.callCount(), 1);
  assert.equal(backend.cursors.length, 0);
  await store.load();
  assert.equal(opened.mock.callCount(), 2);
  assert.equal(lock.access, "server");
  const saved = await store.save([], [habit]);
  assert.deepEqual(saved.habits, [habit]);
});

test("rotation cannot report device-only access while the server keeps its key", async (t) => {
  const backend = fixture(t);
  backend.conceal();
  const { lock, store } = backend.client();
  await store.load();
  await store.save([], [habit]);
  const before = backend.cursors.length;
  backend.intercept((path, _init, send) =>
    path === "/api/auth/vault/rotate" ? new Response(null, { status: 204 }) : send()
  );
  await assert.rejects(
    store.secure(() => lock.rotate(cryptoVault.newRecoveryKey(), false)),
    { code: "TAMPERED" }
  );
  assert.equal(lock.access, "server");
  assert.equal(backend.cursors.length, before);
  backend.intercept((path, _init, send) => {
    const reply = send();
    if (path === "/api/auth/vault/rotate") throw new TypeError("Reply lost");
    return reply;
  });
  const loaded = await store.secure(() => lock.rotate(cryptoVault.newRecoveryKey(), false));
  assert.deepEqual(loaded.habits, [habit]);
  assert.equal(lock.access, "end_to_end");
  assert.equal(backend.rows.get("habitswalk").data.kid, lock.kid);
});

for (const field of ["seal", "epoch"]) {
  test(`a different ${field} in the saved header stops sync`, async (t) => {
    const { backend, lock, store } = await filled(t);
    const before = backend.cursors.length;
    backend.intercept(async (_path, { method }, send) => {
      const reply = send();
      if (method !== "PATCH") return reply;
      const { data } = await reply.json();
      return details({ ...data, [field]: field === "seal" ? "different" : data.epoch + 1 });
    });
    await assert.rejects(
      store.secure(() => lock.replaceRecovery(cryptoVault.newRecoveryKey())),
      { code: "TAMPERED" }
    );
    assert.equal(backend.cursors.length, before);
  });
}

test("a missing wrap on a device slot is refused before sync", async (t) => {
  const backend = fixture(t);
  backend.intercept(async (path, _init, send) => {
    const reply = send();
    if (path !== "/api/auth/vault") return reply;
    const { data } = await reply.json();
    delete data.slots[0].wrap;
    return details(data);
  });
  await assert.rejects(backend.client().store.load(), { code: "TAMPERED" });
  assert.deepEqual(backend.cursors, []);
});

test("replaced and removed unlock methods stop working in a fresh session", async (t) => {
  const { backend, lock, store } = await filled(t);
  const recovery = cryptoVault.newRecoveryKey();
  const passphrase = "a long passphrase";
  await store.secure(() => lock.replaceRecovery(recovery));
  await store.secure(() => lock.addPassphrase(passphrase));
  const password = lock.slots.find(({ kind }) => kind === "password");
  await store.secure(() => lock.remove(password.id));
  await forgetKept(location.origin, backend.id);
  const next = backend.client([backend.password]);
  await assert.rejects(next.store.load(), { status: "locked" });
  await assert.rejects(next.lock.unlock({ recovery: backend.recovery }), /not right/);
  await assert.rejects(next.lock.unlock({ passphrase: "another passphrase" }), /not right/);
  assert.deepEqual((await next.store.secure(() => next.lock.unlock({ passphrase }))).habits, [
    habit,
  ]);
  await forgetKept(location.origin, backend.id);
  const fresh = backend.client([backend.password]);
  await assert.rejects(fresh.store.load(), { status: "locked" });
  const result = await fresh.store.secure(() => fresh.lock.unlock({ recovery }));
  assert.deepEqual(result.habits, [habit]);
  await fresh.store.secure(() => fresh.lock.addPassword());
  assert(fresh.lock.slots.some(({ kind }) => kind === "password"));
  await fresh.store.secure(() => fresh.lock.allowServer());
  assert.equal(fresh.lock.access, "server");
});

test("a previous export key renews the password slot for the next sign-in", async (t) => {
  const { backend } = await filled(t);
  const next = randomBytes(64);
  await forgetKept(location.origin, backend.id);
  const changed = backend.client([next, backend.password]);
  assert.deepEqual((await changed.store.load()).habits, [habit]);
  await forgetKept(location.origin, backend.id);
  await assert.rejects(backend.client([backend.password]).store.load(), { status: "locked" });
  assert.deepEqual((await backend.client([next]).store.load()).habits, [habit]);
});

test("recovery renews a stale password slot after a reset", async (t) => {
  const { backend } = await filled(t);
  await forgetKept(location.origin, backend.id);
  backend.markPasswordStale();
  const reset = randomBytes(64);
  const next = backend.client([reset]);
  await assert.rejects(next.store.load(), { status: "locked" });
  await next.store.secure(() => next.lock.unlock({ recovery: backend.recovery }));
  await forgetKept(location.origin, backend.id);
  assert.deepEqual((await backend.client([reset]).store.load()).habits, [habit]);
});

test("a new session checks the newest cached record and restarts after a server restore", async (t) => {
  const { backend, store, saved } = await filled(t);
  const backup = new Map(backend.rows);
  const completed = record(saved.habits[0], day, day);
  await store.save(saved.habits, [completed]);
  const stored = await cache(backend.id).load();
  assert.equal(stored.length, 2);
  assert.doesNotMatch(JSON.stringify(stored), /Secret walk|2024-02/);
  const newest = Math.max(...stored.map(({ seq }) => seq));
  const { completions, ...added } = { ...habit, id: "read", name: "Read" };
  backend.put(
    "habits",
    added.id,
    cryptoVault.sealValue(backend.key, recordDomain, "habits", added.id, added)
  );
  backend.cursors.length = 0;
  assert.deepEqual((await backend.client().store.load()).habits, [
    completed,
    { ...added, completions },
  ]);
  assert.deepEqual(backend.cursors, [newest - 1, newest + 1]);
  backend.restore(backup);
  backend.cursors.length = 0;
  assert.deepEqual((await backend.client().store.load()).habits, [habit]);
  assert.deepEqual(backend.cursors, [newest, 0]);
  assert.deepEqual(
    (await cache(backend.id).load()).map(({ id }) => id),
    [habit.id]
  );
});

test("replacing a key survives a lost connection at every request and response", async (t) => {
  const rotate = ({ store, lock }) =>
    store.secure(() => lock.rotate(cryptoVault.newRecoveryKey(), true));
  const baseline = await filled(t);
  const start = baseline.backend.requests.length;
  await rotate(baseline);
  const paths = baseline.backend.requests.slice(start);
  const rotation = paths.indexOf("/api/auth/vault/rotate");
  assert(rotation >= 0);
  assert(paths.includes("/api/v1/sync"));
  for (const [index, path] of paths.entries()) {
    for (const phase of ["request", "response"]) {
      await t.test(`${index + 1} ${path} ${phase}`, async (step) => {
        const session = await filled(step);
        const { backend, lock } = session;
        const before = lock.kid;
        let count = 0;
        backend.intercept((_path, _init, send) => {
          const current = count++;
          if (current < index) return send();
          if (current === index && phase === "response") send();
          throw new TypeError("Connection lost");
        });
        await assert.rejects(rotate(session), /Connection lost/);
        backend.intercept(null);
        lock.close();
        await forgetKept(location.origin, backend.id);
        const next = backend.client([backend.password]);
        const loaded = await next.store.load();
        const committed = index > rotation || (index === rotation && phase === "response");
        assert.equal(next.lock.kid !== before, committed);
        assert.equal(loaded.unreadable, 0);
        assert.deepEqual(loaded.habits, [habit]);
        assert.equal(backend.rows.get("habitswalk").data.kid, next.lock.kid);
        assert.equal(next.lock.reencrypting, false);
      });
    }
  }
});

test("returning the unchanged header for a slot edit prevents sync", async (t) => {
  const { backend, lock, store } = await filled(t);
  const before = backend.cursors.length;
  const previous = lock.slots;
  backend.intercept((_path, { method }, send) =>
    method === "PATCH" ? send({ method: "GET" }) : send()
  );
  await assert.rejects(
    store.secure(() => lock.replaceRecovery(cryptoVault.newRecoveryKey())),
    { code: "TAMPERED" }
  );
  assert.deepEqual(lock.slots, previous);
  assert.equal(backend.cursors.length, before);
});

test("a vault error other than a missing vault cannot trigger creation", async (t) => {
  const backend = fixture(t);
  backend.intercept(() => refusal("VAULT_CONFLICT"));
  await assert.rejects(backend.client().store.load(), { code: "VAULT_CONFLICT", httpStatus: 404 });
  assert.deepEqual(backend.requests, ["/api/auth/vault"]);
});

test("rotation fails if the follow-up read cannot establish a trusted vault", async (t) => {
  const { backend, lock, store } = await filled(t);
  const before = backend.cursors.length;
  backend.intercept((path, _init, send) => {
    const reply = send();
    if (path === "/api/auth/vault/rotate") backend.conceal();
    return reply;
  });
  await assert.rejects(
    store.secure(() => lock.rotate(cryptoVault.newRecoveryKey(), false)),
    { code: "TAMPERED" }
  );
  assert.equal(lock.status, "unproven");
  assert.equal(backend.cursors.length, before);
});
