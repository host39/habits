import {
  approveVaultTransferRequestSchema,
  authRoutes,
  mfaCodeRequestSchema,
  vaultTransferBodySchema,
  vaultTransferOfferBodySchema,
  vaultTransferOfferSchema,
  vaultTransferRequestSchema,
} from "@rsauth/contracts";
import type { Keys, TransferContext, TransferRequest } from "@rsauth/vault";
import type { Account } from "@web/auth/AccountGate";
import { AccountError, checkAccountResponse } from "@web/auth/client";

type SignedIn = NonNullable<Account>;
type Crypto = typeof import("@rsauth/vault");
export type Progress = "finishing" | { waitUntil: number } | { qr: string; expiresAt: number };
export type Scan = { text: string; offer: TransferRequest };

async function post(account: SignedIn, path: string, body: unknown, signal: AbortSignal) {
  signal.throwIfAborted();
  const response = await account.request(`/api${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  await checkAccountResponse(response);
  signal.throwIfAborted();
  return response;
}

function wait(ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

async function begin(
  account: SignedIn,
  offer: TransferRequest,
  show: (progress: Progress) => void,
  signal: AbortSignal
) {
  try {
    const reply = await post(account, authRoutes.vaultTransfer, offer, signal);
    if (reply.status !== 204) throw new AccountError("Could not start the transfer.");
    return true;
  } catch (error) {
    if (!(error instanceof AccountError) || error.code !== "VAULT_TRANSFER_PENDING") throw error;
    const delay = Math.min(300, Math.max(1, error.wait ?? 3)) * 1000;
    show({ waitUntil: Date.now() + delay });
    await wait(delay, signal);
    return false;
  }
}

export async function requestKey(
  account: SignedIn,
  crypto: Crypto,
  read: () => Promise<TransferContext>,
  show: (progress: Progress) => void,
  signal: AbortSignal
) {
  for (;;) {
    const transfer = new crypto.VaultTransfer(await read());
    try {
      const offer = vaultTransferOfferSchema.parse(transfer.request());
      if (!(await begin(account, offer, show, signal))) continue;
      const expiresAt = offer.expiresAt * 1000;
      show({ qr: transfer.qr(), expiresAt });
      while (expiresAt > Date.now()) {
        await wait(Math.min(3000, expiresAt - Date.now()), signal);
        if (Date.now() >= expiresAt) break;
        const response = await post(
          account,
          authRoutes.collectVaultTransfer,
          { requestId: offer.requestId },
          signal
        );
        const { sealed } = vaultTransferBodySchema.parse(await response.json()).data;
        if (sealed === null) continue;
        const current = await read();
        signal.throwIfAborted();
        return { ...transfer.finish(current, sealed), header: current.header };
      }
      throw new AccountError("The QR code expired. Request a new code or use your recovery key.");
    } finally {
      transfer.free();
    }
  }
}

/** The camera text stays on this device. Only its public request ID goes to the server. */
export async function inspectScan(
  account: SignedIn,
  crypto: Crypto,
  text: string,
  signal: AbortSignal
): Promise<Scan> {
  let requestId: string;
  try {
    requestId = crypto.transferRequestId(text);
  } catch {
    throw new AccountError("Scan the QR code on the other device’s Unlock Habits screen.");
  }
  const body = vaultTransferRequestSchema.parse({ requestId });
  const response = await post(account, authRoutes.vaultTransferOffer, body, signal);
  const { data: offer } = vaultTransferOfferBodySchema.parse(await response.json());
  if (
    offer.origin !== location.origin ||
    offer.account !== account.id ||
    offer.requestId !== requestId
  )
    throw new AccountError("Both devices must be signed in to the same Habits account and server.");
  return { text, offer };
}

export async function approveScan(
  account: SignedIn,
  crypto: Crypto,
  current: TransferContext,
  keys: Keys,
  scan: Scan,
  signal: AbortSignal,
  code?: string
) {
  if (code) {
    await post(account, authRoutes.mfaStepUp, mfaCodeRequestSchema.parse({ code }), signal);
  }
  const approval = crypto.approveTransfer(current, keys, scan.offer, scan.text);
  const body = approveVaultTransferRequestSchema.parse(approval);
  const result = await post(account, authRoutes.approveVaultTransfer, body, signal);
  if (result.status !== 204) throw new AccountError("Could not confirm the transfer.");
}
