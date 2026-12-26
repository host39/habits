import type { SyncRecord } from "@habits/contracts";
import {
  authRoutes,
  errorResponseSchema,
  openVaultBodySchema,
  sharingBodySchema,
  sharingGroupListBodySchema,
  vaultBodySchema,
  vaultNextBodySchema,
  vaultRetiredListBodySchema,
  vaultServerBodySchema,
} from "@rsauth/contracts";
import type {
  Access,
  Edit,
  Envelope,
  Header,
  Keys,
  Memory,
  RetiredKey,
  Secret,
  Slot,
} from "@rsauth/vault";
import type { KeptKeys } from "@rsauth/vault/kept";
import type { Account } from "@web/auth/AccountGate";
import { AccountError } from "@web/auth/client";

export type Status = "loading" | "locked" | "unlocked" | "started_over" | "unproven";

export function blocksSync(status: Status): boolean {
  return status !== "unlocked" && status !== "loading";
}

const access = (header: Header): Access =>
  header.slots.some(({ kind }) => kind === "server") ? "server" : "only_my_devices";

type Kind = SyncRecord["kind"];
type Crypto = typeof import("@rsauth/vault");
/** What a person can unlock with. The sign-in password unlocks by itself at sign-in. */
export type Unlock = { passphrase: string } | { recovery: string } | { securityKey: true };

/** Names the record format. Records sealed with another label never open. */
export const recordDomain = "habits/record/v1";
const api = (path: string) => `/api${path}`;

export class VaultError extends Error {
  readonly code?: string;
  readonly httpStatus?: number;
  constructor(message: string, code?: string, httpStatus?: number) {
    super(message);
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

/** A server that changed or took back the vault, which no retry repairs. */
const tampered = () =>
  new VaultError(
    "The encryption settings on the server do not match this device. Nothing was sent. Contact your administrator.",
    "TAMPERED"
  );

function vaultMismatch(from: Crypto, error: unknown) {
  return (
    from.isVaultError(error, "Rollback") ||
    from.isVaultError(error, "OnlyMyDevices") ||
    from.isVaultError(error, "Unproven") ||
    from.isVaultError(error, "Seal") ||
    (error instanceof VaultError && error.code === "TAMPERED")
  );
}

let module: Promise<Crypto> | undefined;
/** The module is large, so only accounts that use encryption load it. */
export function loadCrypto(): Promise<Crypto> {
  module ??= import("@rsauth/vault")
    .then(async (crypto) => {
      await crypto.loadVault();
      return crypto;
    })
    .catch((error: unknown) => {
      module = undefined;
      throw error;
    });
  return module;
}

/** Argon2id holds the thread for about a second, so let the page show that it is working. */
const painted = () => new Promise((resolve) => setTimeout(resolve, 50));

export type Vault = ReturnType<typeof vault>;

/** The account's key vault and its browser-local memory of the server. */
export function vault(account: NonNullable<Account>) {
  const server = location.origin;
  let crypto: Crypto | undefined;
  let kept: KeptKeys | undefined;
  let closed = false;
  let status: Status = "locked";
  let header: Header | null = null;
  let keys: Keys | null = null;
  let pending: Keys | undefined;
  let retired: RetiredKey[] = [];
  const known = new Map<string, Keys>();

  function checkpointPlace(kid: string) {
    return `habits.reencrypted.v1.${account.id}.${kid}`;
  }

  function complete(kid: string) {
    return localStorage.getItem(checkpointPlace(kid)) === "1";
  }

  function refuses(kid: string) {
    const current = header?.kid;
    if (!current || kid === current) return false;
    if (complete(current)) return true;
    if (!known.has(kid)) return false;
    // The verified chain starts at the current key. A checkpoint also closes the
    // keys before it, even if the server only supplied some of them at the time.
    for (const newer of known.keys()) {
      if (newer === kid) return false;
      if (complete(newer)) return true;
    }
    return false;
  }

  function lock() {
    keys = null;
    pending = undefined;
    known.clear();
    status = "locked";
  }

  function close() {
    closed = true;
    kept?.close();
    kept = undefined;
    lock();
  }

  function requireActive() {
    if (closed) throw new VaultError("Sign in again to open your habits.");
  }

  const loaded = async () => {
    requireActive();
    crypto ??= await loadCrypto();
    requireActive();
    if (!kept) {
      const { keepUnlocked } = await import("@rsauth/vault/kept");
      requireActive();
      const handle = await keepUnlocked(server, account.id, () => {
        close();
        account.end();
      });
      if (closed) handle.close();
      requireActive();
      kept = handle;
    }
    return { crypto, kept };
  };
  function memory(from: Crypto): Memory {
    const value = localStorage.getItem(from.memoryPlace(server, account.typedUsername));
    return value ? JSON.parse(value) : null;
  }
  function remember(from: Crypto, value: Memory) {
    localStorage.setItem(from.memoryPlace(server, account.typedUsername), JSON.stringify(value));
  }
  function unlocked() {
    if (!crypto || !keys || !header || status !== "unlocked")
      throw new VaultError("Unlock your habits first.");
    return { crypto, keys, header };
  }

  async function request(path: string, method = "GET", body?: unknown, empty = false) {
    requireActive();
    const response = await account.request(api(path), {
      method,
      ...(body !== undefined && {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
    });
    if (response.status === 204) return null;
    if (response.ok) {
      if (empty) throw new VaultError("Unexpected response from the encryption service.");
      return response.json();
    }
    const error = errorResponseSchema.safeParse(await response.json().catch(() => null));
    throw new VaultError(
      error.success ? error.data.error : "Habits is unavailable. Please try again.",
      error.data?.code,
      response.status
    );
  }

  function parseHeader(body: unknown): Header {
    const data = vaultBodySchema.parse(body).data;
    const slots = data.slots.map((slot) => {
      if (slot.kind !== "server" && !slot.wrap) throw tampered();
      return { ...slot, wrap: slot.wrap ?? "" };
    });
    return { ...data, slots };
  }

  async function fetchHeader(): Promise<Header | null> {
    try {
      return parseHeader(await request(authRoutes.vault));
    } catch (error) {
      if (error instanceof VaultError && error.code === "VAULT_MISSING") return null;
      throw error;
    }
  }

  async function serverKey() {
    return vaultServerBodySchema.parse(await request(authRoutes.vaultServer)).data.publicKey;
  }

  async function accept(next: Header, opened?: Keys) {
    const { crypto: from, kept } = await loaded();
    const previous = memory(from);
    const result = await kept.standing(previous, next, retired, opened);
    requireActive();
    if (result.standing !== "ready") throw tampered();
    remember(from, result.memory);
    known.clear();
    let key = result.keys;
    for (;;) {
      const kid = from.keyId(key);
      if (known.has(kid)) throw tampered();
      known.set(kid, key);
      const older = retired.find((entry) => entry.nextKid === kid && entry.wrap);
      if (!older) break;
      key = from.openRetired(key, older);
    }
    keys = result.keys;
    header = next;
    status = "unlocked";
    pending = undefined;
  }

  async function fromServer(from: Crypto, next: Header, previous: Memory) {
    const device = new from.DeviceKey();
    try {
      const data = openVaultBodySchema.parse(
        await request(authRoutes.openVault, "POST", { deviceKey: device.publicKey() })
      ).data;
      if (data.kid !== next.kid) throw tampered();
      await accept(next, device.open(previous, next, account.id, data.sealed));
    } finally {
      device.free();
    }
  }

  async function renewPassword() {
    const { crypto: from, keys, header } = unlocked();
    const [exportKey] = account.exportKeys;
    const slot = from.findPasswordSlot(header);
    if (!slot || !exportKey) return;
    await change({ replace: [from.passwordSlot(keys, slot.id, slot.label, exportKey)] });
  }

  async function fromPassword(from: Crypto, next: Header, previous: Memory) {
    const slot = from.findPasswordSlot(next);
    if (!slot) return;
    for (const [index, exportKey] of account.exportKeys.entries()) {
      try {
        await accept(
          next,
          from.open(next, slot.id, { kind: "password", exportKey }, previous?.epoch ?? null)
        );
      } catch (error) {
        if (!from.isVaultError(error, "StalePassword")) throw error;
        continue;
      }
      if (index) await renewPassword();
      return;
    }
  }

  async function create(from: Crypto, previous: Memory) {
    const epoch = vaultNextBodySchema.parse(await request(authRoutes.vaultNext)).data.epoch;
    const fresh = from.generateKeys();
    const body = from.createVault(
      fresh,
      from.generateIdentity(account.id),
      [],
      await serverKey(),
      Math.max(epoch, (previous?.epoch ?? 0) + 1)
    );
    pending = fresh;
    try {
      return parseHeader(await request(authRoutes.vault, "POST", body));
    } catch (error) {
      // A second tab may have created the account, or the successful response may be lost.
      const current = await fetchHeader();
      if (!current) throw error;
      return current;
    }
  }

  async function adoptCreated(from: Crypto, previous: Memory) {
    const created = await create(from, previous);
    if (pending && from.keyId(pending) === created.kid) await accept(created, pending);
    else await fromServer(from, created, previous);
  }

  async function applyStanding(
    from: Crypto,
    result: Awaited<ReturnType<KeptKeys["standing"]>>,
    next: Header | null,
    previous: Memory
  ) {
    switch (result.standing) {
      case "create":
        await adoptCreated(from, previous);
        break;
      case "ask_server":
        if (!next) throw tampered();
        await fromServer(from, next, previous);
        break;
      case "ready":
        if (!next) throw tampered();
        await accept(next, result.keys);
        break;
      case "locked":
        lock();
        header = next;
        if (next) await fromPassword(from, next, previous);
        break;
    }
  }

  async function follow(): Promise<Status> {
    const { crypto: from, kept } = await loaded();
    const next = await fetchHeader();
    if (!next || next.kid !== header?.kid) {
      retired = vaultRetiredListBodySchema.parse(await request(authRoutes.vaultRetired)).items;
    }
    const previous = memory(from);
    try {
      const offered = pending && next?.kid === from.keyId(pending) ? pending : keys;
      const result = await kept.standing(previous, next, retired, offered ?? undefined);
      await applyStanding(from, result, next, previous);
    } catch (error) {
      if (from.isVaultError(error, "StartedOver")) {
        lock();
        await kept.drop();
        header = null;
        status = "started_over";
        return status;
      }
      if (vaultMismatch(from, error)) {
        lock();
        header = null;
        status = "unproven";
        return status;
      }
      throw error;
    }
    return status;
  }

  async function change(edit: Edit) {
    const { crypto: from, keys, header } = unlocked();
    const next = from.change(keys, header, edit, memory(from)?.epoch ?? null);
    const saved = parseHeader(await request(authRoutes.vault, "PATCH", next.change));
    if (saved.seal !== next.header.seal || saved.epoch !== next.header.epoch) throw tampered();
    await accept(saved, keys);
    await follow();
  }

  function passwordSlot(from: Crypto, key: Keys): Slot[] {
    const [exportKey] = account.exportKeys;
    if (!exportKey) return [];
    return [from.passwordSlot(key, from.newSlotId(), "Sign-In Password", exportKey)];
  }

  async function securityKey(options: PublicKeyCredentialRequestOptionsJSON) {
    return navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options),
    });
  }

  async function rotate(recovery: string, password: boolean) {
    const { crypto: from, keys, header } = unlocked();
    const fresh = from.generateKeys();
    const slots = [
      from.recoverySlot(fresh, from.newSlotId(), "Recovery Key", recovery),
      ...(password ? passwordSlot(from, fresh) : []),
    ];
    const sharing = sharingBodySchema.parse(await request(authRoutes.sharing)).data;
    const groups = sharingGroupListBodySchema.parse(await request(authRoutes.sharingGroups));
    if (groups.total || groups.items.length) throw tampered();
    const state = from.openSharing(sharing, keys, account.id, 0, access(header));
    const seen = memory(from)?.epoch ?? null;
    const sharingState = { ...state, revision: sharing.revision };
    const next =
      access(header) === "server"
        ? from.onlyMyDevices(fresh, keys, header, slots, seen, sharingState, [])
        : from.rotate(fresh, keys, header, slots, seen, sharingState, null);
    pending = fresh;
    let failure: unknown;
    try {
      await request(authRoutes.rotateVault, "POST", next.rotation);
    } catch (error) {
      // The response can be lost after the vault accepted the rotation.
      failure = error;
    }
    await follow();
    if (status !== "unlocked" || unlocked().header.kid !== next.header.kid)
      throw failure ?? tampered();
  }

  return {
    follow,
    close,
    get status() {
      return status;
    },
    get access(): Access | null {
      return header ? access(header) : null;
    },
    get slots(): Slot[] {
      return header?.slots ?? [];
    },
    /** The key id that new records carry. */
    get kid(): string | null {
      return status === "unlocked" ? (header?.kid ?? null) : null;
    },
    get reencrypting(): boolean {
      const current = header;
      return (
        status === "unlocked" &&
        current !== null &&
        access(current) === "only_my_devices" &&
        !complete(current.kid)
      );
    },
    refuses,
    /** Call after a complete sync has verified that no records still need resealing. */
    finishReencryption() {
      const current = unlocked().header;
      if (access(current) !== "only_my_devices") return;
      localStorage.setItem(checkpointPlace(current.kid), "1");
    },
    seal(kind: Kind, id: string, data: unknown): Envelope {
      const { crypto, keys } = unlocked();
      return crypto.sealValue(keys, recordDomain, kind, id, data);
    },
    /** Throws for a record that was changed, moved, or sealed with a key this device lacks. */
    open(kind: Kind, id: string, envelope: Envelope): unknown {
      if (refuses(envelope.kid)) throw new VaultError("This record uses a replaced key.");
      const key = known.get(envelope.kid);
      if (!crypto || !key) throw new VaultError("This record has an unknown key.");
      return crypto.openValue(key, recordDomain, kind, id, envelope);
    },
    async unlock(way: Unlock) {
      const { crypto: from } = await loaded();
      if (!header) throw new VaultError("There is no vault to unlock.");
      const next = header;
      const seen = memory(from)?.epoch ?? 0;
      if ("securityKey" in way) {
        const options = from.securityKeyRequestOptions(location.hostname, next.slots);
        const opened = from.openWithSecurityKey(next, await securityKey(options), seen);
        await accept(next, opened.keys);
      } else {
        await painted();
        await accept(next, tryPhrase(from, next, way, seen));
      }
      if (from.findPasswordSlot(next)?.stale) await renewPassword();
    },

    rotate,

    async allowServer() {
      await change({ openToServer: { server: await serverKey(), account: account.id } });
    },

    async startOver() {
      if (!header || status !== "locked" || access(header) !== "only_my_devices")
        throw new VaultError("This account cannot start over here.");
      await request(authRoutes.startOver, "POST", { kid: header.kid });
    },

    async acknowledgeStartOver() {
      const { crypto: from, kept } = await loaded();
      if (status !== "started_over") throw tampered();
      lock();
      await kept.drop();
      remember(from, null);
    },

    async remove(id: string) {
      await change({ remove: [id] });
    },
    async addPassword() {
      const { crypto, keys } = unlocked();
      await change({ insert: passwordSlot(crypto, keys) });
    },
    async addPassphrase(passphrase: string) {
      const { crypto, keys } = unlocked();
      await painted();
      const slot = crypto.passphraseSlot(keys, crypto.newSlotId(), "Passphrase", passphrase);
      await change({ insert: [slot] });
    },
    async replaceRecovery(recovery: string) {
      const { crypto, keys, header } = unlocked();
      const slot = crypto.recoverySlot(keys, crypto.newSlotId(), "Recovery Key", recovery);
      const old = header.slots.filter(({ kind }) => kind === "recovery_key").map(({ id }) => id);
      await change({ insert: [slot], remove: old });
    },
    async addSecurityKey(name: string) {
      const { crypto, keys, header } = unlocked();
      const rpId = location.hostname;
      const salt = crypto.newPrfSalt();
      const options = crypto.securityKeyCreationOptions(
        { rpId, rpName: "Habits", account: account.id, name: account.username },
        salt,
        header.slots
      );
      const made = crypto.readCreated(
        await navigator.credentials.create({
          publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
            options as PublicKeyCredentialCreationOptionsJSON
          ),
        })
      );
      const evaluate = async () => {
        const request = crypto.securityKeyEvaluationOptions(rpId, made.credentialId, salt);
        return crypto.readAsserted(await securityKey(request)).output;
      };
      const output = made.output ?? (await evaluate());
      const id = crypto.newSlotId();
      const slot = crypto.securityKeySlot(
        keys,
        id,
        name.trim() || "Security Key",
        made.credentialId,
        salt,
        output,
        rpId
      );
      // Some platforms give another output later than at creation. Such a key would never unlock.
      crypto.confirmSlot(keys, slot, { kind: "security_key", output: await evaluate() });
      await change({ insert: [slot] });
    },
  };
}

function tryPhrase(
  from: Crypto,
  header: Header,
  way: { passphrase: string } | { recovery: string },
  seen: number
): Keys {
  const secret: Secret =
    "passphrase" in way
      ? { kind: "passphrase", passphrase: way.passphrase }
      : { kind: "recovery_key", recovery: way.recovery };
  for (const { id } of header.slots.filter(({ kind }) => kind === secret.kind)) {
    try {
      return from.open(header, id, secret, seen);
    } catch (error) {
      if (!from.isVaultError(error, "WrongSecret")) throw error;
    }
  }
  throw new VaultError(
    "passphrase" in way ? "That passphrase is not right." : "That recovery key is not right."
  );
}

/** Text for the person, for anything that a step of encryption throws. */
export function explain(error: unknown): string {
  if (error instanceof VaultError || error instanceof AccountError) return error.message;
  const names: Record<string, string> = {
    RecoveryTypo: "That recovery key has a typing mistake. Check it and try again.",
    WeakPassphrase: "Use at least 12 characters.",
    WrongSecret: "This security key cannot unlock your habits. Try another one.",
    MissingSlot: "This security key cannot unlock your habits. Try another one.",
    NoPrf: "This security key or browser cannot unlock encrypted data. Try another one.",
    NotAllowedError: "The security key was not used. Try again.",
    InvalidStateError: "This security key is already added.",
    Seal: tampered().message,
    Rollback: tampered().message,
  };
  const name = error instanceof Error ? error.name : "";
  return names[name] ?? "That did not work. Check your connection and try again.";
}

export function securityKeysWork(): boolean {
  // Browsers bind a security key to a domain, never to an address such as 127.0.0.1.
  const address = /^[\d.]+$|:/.test(location.hostname);
  return (
    !address &&
    typeof PublicKeyCredential !== "undefined" &&
    "parseCreationOptionsFromJSON" in PublicKeyCredential &&
    "parseRequestOptionsFromJSON" in PublicKeyCredential
  );
}
