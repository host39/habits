import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { habitSchema, syncRequestSchema } from "@habits/contracts";
import "fake-indexeddb/auto";
import { module } from "./support.mjs";

const { loadVault, newRecoveryKey } = await import("@rsauth/vault");
await loadVault(module("rsauth_vault_wasm"));
const { record, streaks, undo } = await import("@web/habits/model");
const { hosted, Locked } = await import("@web/habits/hosted");
const { explain, vault } = await import("@web/habits/vault");
const { cache } = await import("@web/habits/cache");

const day = "2024-02-29";
const daily = { starts: day, cadence: "daily", days: [], target: 1, perDay: 2, rule: "FREQ=DAILY" };
const walk = { id: "walk", name: "Secret walk", group: "Health", archived: false };
const walking = { ...walk, schedules: [daily], completions: [] };
const reply = (status, body) => Response.json(body, { status });
const refuse = (status, code) => reply(status, { error: code, code });

const time = "2026-01-01T00:00:00Z";
let accounts = 0;

/**
 * The server's side of the exchange: versions, the vault, and what it refuses. `fail` drops the
 * connection before (`"request"`) or after (`"response"`) the given request reached the server.
 */
function server() {
  const id = `account-${++accounts}`;
  const records = new Map();
  const state = { header: null, retired: [], seq: 0, epoch: 0, requests: 0, bodies: [], id };
  let failure = null;

  function put(kind, id, data) {
    records.set(kind + id, { kind, id, data, seq: ++state.seq, updatedAt: state.seq });
  }
  /** Returns the code of a refusal. */
  function refusal(push, decrypting) {
    const kid = state.header?.kid;
    const fits = decrypting
      ? kid && push.every(({ data }) => !data.sealed)
      : push.every(({ data }) => !data || data.kid === kid);
    if (fits) return null;
    return kid ? "ENCRYPTION_REQUIRED" : "ENCRYPTION_OFF";
  }
  function sync(path, { cursor, push }) {
    const kid = state.header?.kid;
    const code = refusal(push, path.endsWith("/decrypt"));
    if (code) return refuse(409, code);
    const accepted = [];
    const rejected = [];
    const own = new Set();
    for (const { kind, id, base, data } of push) {
      const current = records.get(kind + id);
      if (current && current.seq !== base) {
        const { data, seq, updatedAt } = current;
        rejected.push({ kind, id, reason: "conflict", current: { data, seq, updatedAt } });
        continue;
      }
      if (!data && kid && id.startsWith("occurrence-")) {
        records.delete(kind + id);
        state.seq++;
      } else put(kind, id, data);
      own.add(kind + id);
      accepted.push({ kind, id, seq: state.seq });
    }
    const pull = [...records.values()]
      .filter((entry) => entry.seq > cursor && !own.has(entry.kind + entry.id))
      .sort((a, b) => a.seq - b.seq);
    return reply(200, { accepted, rejected, pull, cursor: state.seq, more: false });
  }
  function change(header, { add, replace, remove, seal }) {
    const gone = new Set([...remove, ...replace.map((slot) => slot.id)]);
    const kept = header.slots.filter((slot) => !gone.has(slot.id));
    return { ...header, seal, slots: [...kept, ...replace, ...add] };
  }
  function retire({ kid, epoch }, body, rotated) {
    const { retiredSeal: seal, retiredWrap: wrap, kid: nextKid } = body;
    const next = rotated && { nextKid, wrap };
    state.retired.push({ kid, epoch, seal, retiredAt: time, ...next });
    return rotated ? body : null;
  }
  function write(method, path, body) {
    const { header } = state;
    if (path === "/api/auth/vault" && method === "POST") {
      if (header) return refuse(409, "VAULT_EXISTS");
      state.header = stamp(body, body.epoch);
    } else {
      if (body.epoch !== header?.epoch) return refuse(409, "VAULT_CONFLICT");
      const next =
        method === "PATCH" ? change(header, body) : retire(header, body, path.endsWith("/rotate"));
      state.header = next && stamp(next, header.epoch + 1);
    }
    if (!state.header) return new Response(null, { status: 204 });
    state.epoch = state.header.epoch;
    return reply(200, { data: state.header });
  }
  function vaults(path, method, body) {
    if (method !== "GET") return write(method, path, body);
    if (path.endsWith("/disable")) return new Response(null, { status: 204 });
    if (path.endsWith("/next")) return reply(200, { data: { epoch: state.epoch + 1 } });
    if (path.endsWith("/retired"))
      return reply(200, { items: state.retired, total: state.retired.length });
    return state.header ? reply(200, { data: state.header }) : refuse(404, "VAULT_MISSING");
  }
  function stamp({ scheme, kid, verifier, seal, slots }, epoch) {
    return {
      scheme,
      kid,
      verifier,
      seal,
      epoch,
      createdAt: time,
      updatedAt: time,
      slots: slots.map((slot) => ({ stale: false, createdAt: time, updatedAt: time, ...slot })),
    };
  }

  return {
    state,
    records,
    put,
    failAt(request, when) {
      state.requests = 0;
      failure = { request, when };
    },
    recover() {
      failure = null;
    },
    dump: () => JSON.stringify([...records.values()]),
    async request(path, { method = "GET", body } = {}) {
      state.requests++;
      const lost = failure && state.requests >= failure.request;
      // Once the connection is gone, it stays gone.
      if (lost && (failure.when === "request" || state.requests > failure.request))
        throw new TypeError("Failed to fetch");
      const parsed = body && JSON.parse(body);
      if (path.startsWith("/api/v1/sync")) state.bodies.push(body);
      const response = path.startsWith("/api/v1/sync")
        ? sync(path, syncRequestSchema.parse(parsed))
        : vaults(path, method, parsed);
      if (lost) throw new TypeError("Failed to fetch");
      return response;
    },
  };
}

/** A browser of its own: local storage and the record cache belong to it. */
function device(backend, exportKeys, storage = new Map()) {
  const account = {
    id: `${backend.state.id}`,
    username: "test",
    exportKeys,
    request: backend.request,
  };
  const local = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  };
  const lock = vault(account);
  const store = hosted(account, lock);
  /** Node has one `localStorage`, so each call brings its device's own. */
  const on = (work) => {
    globalThis.localStorage = local;
    return work();
  };
  return {
    storage,
    lock,
    load: () => on(store.load),
    refresh: () => on(store.refresh),
    save: (before, after) => on(() => store.save(before, after)),
    encrypt: (recovery, password = true) => on(() => store.encrypt(recovery, password)),
    decrypt: () => on(store.decrypt),
    confirm: () => on(() => store.secure(() => lock.forget())),
    unlock: (way) => on(() => store.secure(() => lock.unlock(way))),
    secure: (work) => on(() => store.secure(work)),
  };
}

const password = () => [new Uint8Array(randomBytes(64))];

async function filled(keys = password()) {
  const backend = server();
  const first = device(backend, keys);
  await first.load();
  const { habits } = await first.save([], [walking]);
  const saved = await first.save(habits, [
    record(record(habits[0], day, day), "2024-03-01", "2024-03-01"),
  ]);
  return { backend, first, keys, plain: saved.habits };
}

/** What a person sees, whatever the ids of the events are. */
function shown(habits) {
  const plain = JSON.parse(JSON.stringify(habits));
  return plain.map(({ completions, ...habit }) => ({
    ...habitSchema.parse(habit),
    streaks: streaks({ ...habit, completions }, "2024-03-02"),
    days: completions.map((event) => [event.day, event.recordedAt]).sort(),
  }));
}

function sealedOnly(backend) {
  for (const { id, data } of backend.records.values()) {
    assert(!id.startsWith("occurrence-"), "A plain completion id reveals its day.");
    assert(data === null || data.sealed);
  }
  assert.doesNotMatch(backend.dump(), /Secret|Health|2024-0|daily|recordedAt/);
}

test("encryption hides the content and shows the same calendar and statistics", async () => {
  const { backend, first, plain } = await filled();
  assert.match(backend.dump(), /Secret walk/);
  const { habits } = await first.encrypt(newRecoveryKey());
  sealedOnly(backend);
  assert.deepEqual(shown(habits), shown(plain));
  const off = await first.decrypt();
  assert.equal(backend.state.header, null);
  assert.deepEqual(shown(off.habits), shown(plain));
  assert.doesNotMatch(backend.dump(), /sealed/);
});

test("unlocked sync seals readable records left by an interrupted transition", async () => {
  const { backend, first, keys, plain } = await filled();
  const readable = [...backend.records.values()];
  await first.encrypt(newRecoveryKey());

  // Model a vault that is active while its records still need to be sealed.
  backend.records.clear();
  for (const { kind, id, data } of readable) backend.put(kind, id, data);

  const next = device(backend, keys);
  const { habits, unreadable } = await next.load();
  assert.equal(next.lock.status, "unlocked");
  assert.equal(unreadable, 0);
  assert.deepEqual(shown(habits), shown(plain));
  sealedOnly(backend);
  const stored = [...backend.records.values()];
  assert.deepEqual(stored.map(({ kind }) => kind).sort(), ["completions", "completions", "habits"]);
  for (const { data } of stored) assert.equal(data?.kid, next.lock.kid);
});

test("a conflict with a newer completion tombstone still gets repaired", async () => {
  const { backend, keys } = await filled();
  const id = `occurrence-${"a".repeat(64)}`;
  backend.put("completions", id, null);
  const request = backend.request;
  let changed = false;
  backend.request = (path, init) => {
    const changes = init?.body && path === "/api/v1/sync" ? JSON.parse(init.body).push : [];
    if (!changed && changes.some((change) => change.id === id && change.data === null)) {
      backend.put("completions", id, null);
      changed = true;
    }
    return request(path, init);
  };
  await device(backend, keys).encrypt(newRecoveryKey());
  assert.equal(changed, true);
  assert.equal(backend.records.has(`completions${id}`), false);
  sealedOnly(backend);
});

test("a second device unlocks with the password and shares one id for the same slot", async () => {
  const { backend, first, keys, plain } = await filled();
  await first.encrypt(newRecoveryKey());
  const second = device(backend, keys);
  const { habits } = await second.load();
  assert.deepEqual(shown(habits), shown(plain));
  const seen = (await first.load()).habits;
  await first.save(seen, [record(seen[0], day, day)]);
  const same = await second.save(habits, [record(habits[0], day, day)]);
  assert.equal(same.rejected, true);
  assert.equal(same.habits[0].completions.filter((event) => event.day === day).length, 2);
  const undone = await second.save(same.habits, [undo(same.habits[0], day, day)]);
  assert.equal(undone.rejected, false);
  assert.deepEqual(shown(await first.refresh()), shown(undone.habits));
  sealedOnly(backend);
});

test("a locked device reads and sends nothing until the recovery key opens it", async () => {
  const { backend, first, plain } = await filled();
  const recovery = newRecoveryKey();
  await first.encrypt(recovery, false);
  const second = device(backend, password());
  const before = backend.state.bodies.length;
  await assert.rejects(second.load(), Locked);
  await assert.rejects(second.save([], [walking]), Locked);
  await assert.rejects(second.unlock({ recovery: newRecoveryKey() }), (error) => {
    assert.equal(explain(error), "That recovery key is not right.");
    return true;
  });
  await assert.rejects(second.unlock({ recovery: `${recovery}A` }), (error) => {
    assert.match(explain(error), /recovery key/);
    return true;
  });
  assert.equal(backend.state.bodies.length, before);
  const { habits } = await second.unlock({ recovery });
  assert.deepEqual(shown(habits), shown(plain));
});

test("an open device follows encryption on and asks before following it off", async () => {
  const { backend, first, keys, plain } = await filled();
  const second = device(backend, keys);
  const { habits } = await second.load();
  await first.encrypt(newRecoveryKey());
  const late = await second.save(habits, [{ ...habits[0], name: "Secret late" }]);
  assert.equal(late.rejected, true);
  sealedOnly(backend);
  const renamed = await second.save(late.habits, [{ ...late.habits[0], name: "Secret run" }]);
  assert.equal(renamed.rejected, false);
  sealedOnly(backend);
  const { habits: off } = await first.decrypt();
  assert.equal(off[0].name, "Secret run");
  const before = backend.state.bodies.length;
  await assert.rejects(second.refresh(), Locked);
  assert.equal(second.lock.status, "ended");
  await assert.rejects(second.save(renamed.habits, [walking]), Locked);
  assert.equal(backend.state.bodies.length, before);
  const back = await second.confirm();
  assert.deepEqual(shown(back.habits), shown([{ ...plain[0], name: "Secret run" }]));
});

test("a locked device remembers that it saw encryption before the next sign-in", async () => {
  const { backend, first } = await filled();
  await first.encrypt(newRecoveryKey());
  const locked = device(backend, []);
  await assert.rejects(locked.load(), Locked);
  assert.equal(locked.lock.status, "locked");

  await first.decrypt();
  const before = backend.state.bodies.length;
  const reload = device(backend, [], locked.storage);
  await assert.rejects(reload.load(), Locked);
  assert.equal(reload.lock.status, "unproven");
  assert.equal(backend.state.bodies.length, before);
});

test("a refused disable preflight keeps records sealed", async () => {
  const { backend, first, keys } = await filled();
  await first.encrypt(newRecoveryKey());
  const request = backend.request;
  backend.request = (path, init) =>
    path.endsWith("/disable") ? refuse(403, "REAUTH_REQUIRED") : request(path, init);
  const reloaded = device(backend, keys);

  await assert.rejects(reloaded.decrypt(), /REAUTH_REQUIRED/);
  assert.equal(reloaded.lock.status, "unlocked");
  sealedOnly(backend);
});

test("a record moved or changed on the server is not shown", async () => {
  const { backend, first, keys } = await filled();
  await first.encrypt(newRecoveryKey());
  const [one, two] = [...backend.records.values()].filter((entry) => entry.kind === "completions");
  const { data } = one;
  backend.put("completions", two.id, data);
  backend.put("completions", one.id, { ...data, sealed: `${data.sealed.slice(0, -4)}AAAA` });
  const result = await device(backend, keys).load();
  assert.equal(result.habits[0].completions.length, 0);
  assert.equal(result.unreadable, 2);
  // Turning off would write back everything but these, and then delete their key.
  await assert.rejects(first.decrypt(), /encryption stays on/);
  assert(backend.state.header);
});

test("a server that hides the vault gets nothing until the person agrees", async () => {
  const { backend, first, keys } = await filled();
  await first.encrypt(newRecoveryKey());
  const { header } = backend.state;
  backend.state.header = null;
  const before = backend.state.bodies.length;
  const again = device(backend, keys, first.storage);
  for (const each of [first, again]) {
    await assert.rejects(each.load(), Locked);
    assert.equal(each.lock.status, "unproven");
  }
  backend.state.header = { ...header, epoch: header.epoch - 1 };
  await assert.rejects(first.load(), /Nothing was sent/);
  assert.equal(backend.state.bodies.length, before);
});

test("a server that takes the new vault and then denies it gets nothing", async () => {
  const { backend, first } = await filled();
  const honest = backend.request;
  let sent;
  backend.request = async (path, init) => {
    const response = await honest(path, init);
    if (init?.method === "POST" && path === "/api/auth/vault") {
      backend.state.header = null;
      sent = backend.state.bodies.length;
    }
    return response;
  };
  const tab = device(backend, password(), first.storage);
  await tab.load();
  await assert.rejects(tab.encrypt(newRecoveryKey()), Locked);
  await assert.rejects(tab.save([], [walking]), Locked);
  assert.equal(tab.lock.status, "unproven");
  assert.equal(backend.state.bodies.length, sent);
});

test("a server that says that the vault changed and keeps it gets nothing", async () => {
  const works = {
    "a new way to unlock": (each) =>
      each.secure(() => each.lock.addPassphrase("a long passphrase")),
    "a new key": (each) => each.encrypt(newRecoveryKey()),
    "turning off": (each) => each.decrypt(),
  };
  for (const [name, work] of Object.entries(works)) {
    const { backend, first, keys } = await filled();
    const recovery = newRecoveryKey();
    await first.encrypt(recovery);
    const honest = backend.request;
    let sent;
    backend.request = async (path, init) => {
      const isChange = path.startsWith("/api/auth/vault") && (init?.method ?? "GET") !== "GET";
      if (!isChange) return honest(path, init);
      sent = backend.state.bodies.length;
      return new Response(null, { status: 204 });
    };
    const tab = device(backend, keys, first.storage);
    await tab.load();
    await assert.rejects(work(tab).then(tab.load), /Nothing was sent/, name);
    const next = device(backend, keys, first.storage);
    await assert.rejects(next.load(), name);
    await assert.rejects(next.unlock({ recovery }), name);
    assert.equal(backend.state.bodies.length, sent, name);
  }
});

test("a refused end returns to encrypted sync and gives no consent for a later end", async () => {
  const { backend, first, keys, plain } = await filled();
  await first.encrypt(newRecoveryKey());
  const request = backend.request;
  const attempts = [];
  let declined;
  backend.request = (path, init) => {
    if (path.endsWith("/disable")) {
      attempts.push(init.method);
      if (init.method === "POST") {
        declined = JSON.parse(init.body);
        return refuse(409, "VAULT_CONFLICT");
      }
    }
    return request(path, init);
  };
  const second = device(backend, keys);
  await second.load();
  await assert.rejects(second.decrypt(), /VAULT_CONFLICT/);
  assert.deepEqual(attempts, ["GET", "GET", "POST"]);
  const { habits } = await second.load();
  assert.deepEqual(shown(habits), shown(plain));
  sealedOnly(backend);

  assert.ok(declined);
  const original = backend.state.header;
  backend.state.header = null;
  backend.state.retired = [
    {
      kid: original.kid,
      epoch: original.epoch,
      seal: declined.retiredSeal,
      retiredAt: time,
    },
  ];
  const before = backend.state.bodies.length;
  await assert.rejects(second.save(habits, [{ ...habits[0], name: "Secret run" }]), Locked);
  assert.equal(second.lock.status, "ended");
  assert.equal(backend.state.bodies.length, before);

  backend.state.header = original;
  backend.state.retired = [];
  const resumed = backend.state.bodies.length;
  await assert.rejects(second.confirm(), /Encryption is still on/);
  assert.equal(backend.state.bodies.length, resumed);
  assert.deepEqual(shown((await second.load()).habits), shown(plain));
  sealedOnly(backend);
});

test("only the device that turned encryption off can skip confirmation", async () => {
  const { backend, first, keys, plain } = await filled();
  await first.encrypt(newRecoveryKey());
  const second = device(backend, keys);
  await second.load();
  const old = backend.state.header;
  await first.decrypt();
  const before = backend.state.bodies.length;
  await assert.rejects(second.load(), Locked);
  assert.equal(second.lock.status, "ended");
  const again = device(backend, keys, second.storage);
  await assert.rejects(again.load(), Locked);
  assert.equal(again.lock.status, "unproven");
  assert.equal(backend.state.bodies.length, before);
  await again.confirm();
  for (const each of [first, second]) {
    const next = device(backend, keys, each.storage);
    assert.deepEqual(shown((await next.load()).habits), shown(plain));
    assert.equal(next.lock.status, "off");
  }
  backend.state.header = old;
  for (const each of [first, second])
    await assert.rejects(device(backend, keys, each.storage).load(), /Nothing was sent/);
  backend.state.header = null;
  await device(backend, keys).encrypt(newRecoveryKey());
  await device(backend, keys, second.storage).load();
  backend.state.header = null;
  await assert.rejects(device(backend, keys, second.storage).load(), Locked);
});

test("ways to unlock can be added, replaced and removed", async () => {
  const { backend, first, plain } = await filled();
  const old = newRecoveryKey();
  await first.encrypt(old);
  const recovery = newRecoveryKey();
  await first.secure(() => first.lock.replaceRecovery(recovery));
  await first.secure(() => first.lock.addPassphrase("a long passphrase"));
  const slot = first.lock.slots.find(({ kind }) => kind === "password");
  await first.secure(() => first.lock.remove(slot.id));
  const second = device(backend, password());
  await assert.rejects(second.load(), Locked);
  await assert.rejects(second.unlock({ recovery: old }), /not right/);
  await assert.rejects(second.unlock({ passphrase: "another passphrase" }), /not right/);
  const { habits } = await second.unlock({ passphrase: "a long passphrase" });
  assert.deepEqual(shown(habits), shown(plain));
  await assert.rejects(
    first.secure(() => first.lock.addPassphrase("short")),
    (error) => {
      assert.equal(explain(error), "Use at least 12 characters.");
      return true;
    }
  );
});

test("a changed password renews its way to unlock", async () => {
  const { backend, first, keys, plain } = await filled();
  const recovery = newRecoveryKey();
  await first.encrypt(recovery);
  // The setup rotated, so the sign-in has the new export key and the one before it.
  const [next] = password();
  await device(backend, [next, ...keys]).load();
  const second = await device(backend, [next]).load();
  assert.deepEqual(shown(second.habits), shown(plain));
  const [reset] = password();
  const third = device(backend, [reset]);
  await assert.rejects(third.load(), Locked);
  await third.unlock({ recovery });
  await device(backend, [reset]).load();
});

test("a new session downloads only what changed, and starts over after a restored server", async () => {
  const { backend, first, keys, plain } = await filled();
  await first.encrypt(newRecoveryKey());
  const stored = await cache(backend.state.id).load();
  assert.doesNotMatch(JSON.stringify(stored), /Secret|2024-0/);
  const newest = Math.max(...stored.map(({ seq }) => seq));
  backend.state.bodies = [];
  const { habits } = await device(backend, keys, first.storage).load();
  assert.deepEqual(shown(habits), shown(plain));
  assert.equal(JSON.parse(backend.state.bodies[0]).cursor, newest - 1);
  const backup = structuredClone([...backend.records]);
  const { seq } = backend.state;
  await first.save((await first.load()).habits, [{ ...habits[0], name: "Secret lost" }]);
  backend.records.clear();
  for (const [key, entry] of backup) backend.records.set(key, entry);
  backend.state.seq = seq;
  const restored = await device(backend, keys, first.storage).load();
  assert.deepEqual(shown(restored.habits), shown(plain));
});

const changes = {
  "turning on": {
    work: (each) => each.encrypt(newRecoveryKey()),
    done: (backend) => backend.state.header && sealedOnly(backend),
  },
  "replacing the key": {
    before: (each) => each.encrypt(newRecoveryKey()),
    work: (each) => each.encrypt(newRecoveryKey()),
    done(backend) {
      sealedOnly(backend);
      for (const { data } of backend.records.values())
        assert(!data || data.kid === backend.state.header.kid);
    },
  },
  "turning off": {
    before: (each) => each.encrypt(newRecoveryKey()),
    work: (each) => each.decrypt(),
    done(backend) {
      if (backend.state.header) return sealedOnly(backend);
      assert.doesNotMatch(backend.dump(), /sealed/);
    },
  },
};
for (const [name, { before, work, done }] of Object.entries(changes)) {
  test(`${name} survives an interruption at every request`, async () => {
    for (const when of ["request", "response"]) {
      for (let request = 1; ; request++) {
        const { backend, first, keys, plain } = await filled();
        await before?.(first);
        backend.failAt(request, when);
        const failed = await work(first).then(
          () => false,
          () => true
        );
        const finished = !failed;
        backend.recover();
        // The tab was closed, so a new session of the same person continues.
        const next = device(backend, keys);
        const { habits, unreadable } = await next.load();
        assert.equal(unreadable, 0);
        assert.deepEqual(shown(habits), shown(plain), `${when} ${request}`);
        done(backend);
        if (
          name === "turning off" &&
          failed &&
          !backend.state.header &&
          first.lock.status !== "off"
        ) {
          const before = backend.state.bodies.length;
          await assert.rejects(first.load(), Locked);
          assert.equal(first.lock.status, "ended");
          assert.equal(backend.state.bodies.length, before);
          await first.confirm();
        }
        const same = await first.load();
        assert.deepEqual(shown(same.habits), shown(plain), `${when} ${request}`);
        if (finished) {
          assert(request > 3);
          break;
        }
      }
    }
  });
}
