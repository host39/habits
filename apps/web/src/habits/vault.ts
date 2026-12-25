import type { SyncRecord } from "@habits/contracts";
import {
  authRoutes,
  errorResponseSchema,
  vaultBodySchema,
  vaultNextBodySchema,
  vaultRetiredListBodySchema,
} from "@rsauth/contracts";
import type { Edit, Envelope, Header, Keys, RetiredKey, Secret, Slot } from "@rsauth/vault";
import type { Account } from "@web/auth/AccountGate";
import { AccountError } from "@web/auth/client";

/**
 * What an account's records are on this device. A device pauses while locked or awaiting consent.
 * `unproven` means that the server reports no encryption but cannot prove that its owner ended it.
 */
export type Status = "off" | "ended" | "locked" | "unlocked" | "unproven";

export function awaitsEndConsent(status: Status): boolean {
  return status === "ended" || status === "unproven";
}
export function blocksSync(status: Status): boolean {
  return status === "locked" || awaitsEndConsent(status);
}

type Kind = SyncRecord["kind"];
type Crypto = typeof import("@rsauth/vault");
/** What a person can unlock with. The sign-in password unlocks by itself at sign-in. */
export type Unlock = { passphrase: string } | { recovery: string } | { securityKey: true };

/** Names the record format. Records sealed with another label never open. */
const label = "habits/record/v1";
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

/**
 * The account's key vault. The key stays in memory, so a reload asks to unlock again. Only the
 * highest version of the vault seen is stored, which exposes a server that serves an older one.
 */
export function vault(account: NonNullable<Account>) {
  const storageKey = `habits.vault.${account.id}`;
  const observedKey = `habits.encryption-observed.${account.id}`;
  let crypto: Crypto | undefined;
  let status: Status = "off";
  let header: Header | null = null;
  let keys: Keys | null = null;
  /** Sent to the server without an answer yet, so the vault may already use it. */
  let pending: Keys | null = null;
  let retired: RetiredKey[] = [];
  /** Every key that opens a record of this account, by its id. */
  const known = new Map<string, Keys>();

  // Below zero once this device turned encryption off, so that no vault is an answer to believe.
  const stored = () => Number(localStorage.getItem(storageKey)) || 0;
  const seen = () => Math.abs(stored());
  function remember(epoch: number) {
    if (epoch > stored()) localStorage.setItem(storageKey, String(epoch));
  }
  /** The vault of `epoch` was turned off, and does not come back. */
  function rememberEnd(epoch: number) {
    localStorage.setItem(storageKey, String(-Math.max(seen(), epoch + 1)));
    localStorage.removeItem(observedKey);
  }
  const loaded = async () => {
    crypto ??= await loadCrypto();
    return crypto;
  };
  function unlocked() {
    if (!crypto || !keys || !header || status !== "unlocked")
      throw new VaultError("Unlock your habits first.");
    return { crypto, keys, header };
  }

  async function request(path: string, method = "GET", body?: unknown, empty = false) {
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

  async function fetchHeader(): Promise<Header | null> {
    try {
      return vaultBodySchema.parse(await request(authRoutes.vault)).data;
    } catch (error) {
      if (error instanceof VaultError && error.code === "VAULT_MISSING") return null;
      throw error;
    }
  }

  /** Walks back from the current key to every key it replaced. */
  function collectKeys(from: Crypto, current: Keys) {
    let key = current;
    for (;;) {
      const kid = from.keyId(key);
      if (known.has(kid) && kid !== from.keyId(current)) return;
      known.set(kid, key);
      const previous = retired.find((entry) => entry.nextKid === kid && entry.wrap);
      if (!previous) return;
      key = from.openRetired(key, previous);
    }
  }

  /** Opens the password slot with what the sign-in left, and renews a slot of an older password. */
  async function unlockWithPassword(from: Crypto, vault: Header) {
    const slot = from.findPasswordSlot(vault);
    if (!slot) return;
    for (const [index, exportKey] of account.exportKeys.entries()) {
      try {
        accept(from, vault, from.open(vault, slot.id, { kind: "password", exportKey }, seen()));
      } catch (error) {
        if (!from.isVaultError(error, "StalePassword")) throw error;
        continue;
      }
      if (index) await renewPassword();
      return;
    }
  }

  function accept(from: Crypto, vault: Header, opened: Keys) {
    keys = opened;
    header = vault;
    status = "unlocked";
    remember(vault.epoch);
    localStorage.removeItem(observedKey);
    collectKeys(from, opened);
  }

  /** After the password changed, its slot opens with the old one only. */
  async function renewPassword() {
    const current = unlocked();
    const slot = current.crypto.findPasswordSlot(current.header);
    const [exportKey] = account.exportKeys;
    if (!slot || !exportKey) return;
    const next = current.crypto.passwordSlot(current.keys, slot.id, slot.label, exportKey);
    try {
      await change({ replace: [next] });
    } catch {
      // The other ways to unlock still work, and the next sign-in tries again.
    }
  }

  /** Keys only end when the vault changes, so an unchanged one needs no request. */
  async function followRetired(from: Crypto, next: Header | null) {
    if (next?.kid === header?.kid && (!keys || from.keyId(keys) === next?.kid)) return;
    const body = await request(authRoutes.vaultRetired);
    retired = vaultRetiredListBodySchema.parse(body).items;
  }

  function judge(from: Crypto, next: Header | null, turningOff: boolean): Status {
    try {
      return from.standing(keys, seen(), next, retired, turningOff);
    } catch (error) {
      if (from.isVaultError(error, "Unproven")) return "unproven";
      throw tampered();
    }
  }

  function verifiedEnd(): number {
    const kid = keys && crypto?.keyId(keys);
    return retired.find((entry) => entry.kid === kid)?.epoch ?? seen();
  }

  function finishEnd(epoch: number) {
    rememberEnd(epoch);
    keys = null;
    pending = null;
    header = null;
    retired = [];
    status = "off";
  }

  function needsProof() {
    return Boolean(keys || pending || stored() > 0 || localStorage.getItem(observedKey));
  }

  async function observe(from: Crypto, next: Header) {
    remember(seen());
    if (stored() === 0) localStorage.setItem(observedKey, "1");
    if (keys && status === "unlocked") accept(from, next, keys);
    else {
      keys = null;
      await unlockWithPassword(from, next);
    }
  }

  async function follow(): Promise<Status> {
    return adopt(await fetchHeader());
  }

  async function adopt(next: Header | null, turningOff = false): Promise<Status> {
    if (!next && !needsProof()) {
      header = null;
      status = "off";
      return status;
    }
    const from = await loaded();
    if (pending && next && from.keyId(pending) === next.kid) keys = pending;
    await followRetired(from, next);
    status =
      !next && !keys && localStorage.getItem(observedKey)
        ? "unproven"
        : judge(from, next, turningOff);
    if (awaitsEndConsent(status)) return status;
    header = next;
    if (next) await observe(from, next);
    return status;
  }

  async function change(edit: Edit) {
    const { crypto, keys, header } = unlocked();
    const next = crypto.change(keys, header, edit, seen());
    await request(authRoutes.vault, "PATCH", next.change);
    // A server that keeps the earlier vault after this answer is not believed.
    remember(next.header.epoch);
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

  return {
    follow,
    get status() {
      return status;
    },
    get slots(): Slot[] {
      return header?.slots ?? [];
    },
    /** The key id that new records carry. */
    get kid(): string | null {
      return status === "unlocked" ? (header?.kid ?? null) : null;
    },
    seal(kind: Kind, id: string, data: unknown): Envelope {
      const { crypto, keys } = unlocked();
      return crypto.sealValue(keys, label, kind, id, data);
    },
    /** Throws for a record that was changed, moved, or sealed with a key this device lacks. */
    open(kind: Kind, id: string, envelope: Envelope): unknown {
      const key = known.get(envelope.kid);
      if (!crypto || !key) throw new VaultError("This record has an unknown key.");
      return crypto.openValue(key, label, kind, id, envelope);
    },
    /**
     * The id of a scheduled completion in an encrypted account. Its plain id is a hash of the
     * habit and the day, so anyone could test which day it stands for. Keyed, it still is the
     * same on every device.
     */
    async slotId(derived: string): Promise<string> {
      const text = new TextEncoder();
      const { subtle } = globalThis.crypto;
      const root = await subtle.importKey("raw", text.encode(unlocked().keys), "HKDF", false, [
        "deriveKey",
      ]);
      const key = await subtle.deriveKey(
        {
          name: "HKDF",
          hash: "SHA-256",
          salt: new Uint8Array(),
          info: text.encode("habits/completion-id/v1"),
        },
        root,
        { name: "HMAC", hash: "SHA-256", length: 256 },
        false,
        ["sign"]
      );
      const digest = new Uint8Array(await subtle.sign("HMAC", key, text.encode(derived)));
      return `slot-${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    },

    async unlock(way: Unlock) {
      const from = await loaded();
      if (!header) throw new VaultError("Encryption is off.");
      if ("securityKey" in way) {
        const options = from.securityKeyRequestOptions(location.hostname, header.slots);
        const opened = from.openWithSecurityKey(header, await securityKey(options), seen());
        accept(from, header, opened.keys);
      } else {
        await painted();
        accept(from, header, tryPhrase(from, header, way, seen()));
      }
      // Its slot did not open with this sign-in, or nobody would have been asked.
      await renewPassword();
    },

    /** Creates the vault. Records are encrypted by the sync that follows. */
    async create(recovery: string, password: boolean) {
      const from = await loaded();
      const next = vaultNextBodySchema.parse(await request(authRoutes.vaultNext)).data.epoch;
      const fresh = from.generateKeys();
      const slots = [
        from.recoverySlot(fresh, from.newSlotId(), "Recovery Key", recovery),
        ...(password ? passwordSlot(from, fresh) : []),
      ];
      const epoch = Math.max(next, seen() + 1);
      const body = from.createVault(fresh, slots, epoch);
      pending = fresh;
      await request(authRoutes.vault, "POST", body);
      // From here on this device does not believe a server that says there is no encryption.
      remember(epoch);
    },

    /** Replaces the key. Only the ways to unlock given here open the new one. */
    async rotate(recovery: string, password: boolean) {
      const { crypto, keys, header } = unlocked();
      const fresh = crypto.generateKeys();
      const slots = [
        crypto.recoverySlot(fresh, crypto.newSlotId(), "Recovery Key", recovery),
        ...(password ? passwordSlot(crypto, fresh) : []),
      ];
      const next = crypto.rotate(fresh, keys, header, slots, seen(), null);
      pending = fresh;
      await request(authRoutes.rotateVault, "POST", next.rotation);
      remember(next.header.epoch);
    },

    /** Refuse any policy failure before rewriting records. Existing sealed records are expected. */
    async prepareDisable() {
      unlocked();
      try {
        await request(authRoutes.disableVault, "GET", undefined, true);
      } catch (error) {
        if (
          !(
            error instanceof VaultError &&
            error.httpStatus === 409 &&
            error.code === "VAULT_IN_USE"
          )
        )
          throw error;
      }
    },

    /** Deletes the vault. Every record must be plaintext again before this. */
    async disable() {
      const { crypto, keys, header } = unlocked();
      await request(authRoutes.disableVault, "GET", undefined, true);
      await request(authRoutes.disableVault, "POST", crypto.disable(keys, header, seen()), true);
      remember(header.epoch + 1);
      if ((await adopt(await fetchHeader(), true)) !== "off")
        throw new VaultError("Could not confirm that encryption ended. Retry sync.");
      finishEnd(verifiedEnd());
    },

    /** The person confirmed that encryption was turned off elsewhere. */
    async forget() {
      const next = await fetchHeader();
      const standing = await adopt(next);
      if (next || !awaitsEndConsent(standing))
        throw new VaultError("Encryption is still on. Retry sync to check the current settings.");
      finishEnd(standing === "ended" ? verifiedEnd() : seen());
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
