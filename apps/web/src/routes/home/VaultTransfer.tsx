import type { Account } from "@web/auth/AccountGate";
import { AccountError, hasSecurityKey, securityKeyStepUp } from "@web/auth/client";
import { AccountProblem, useAccountAction, useClock } from "@web/auth/controls";
import { inspectScan, type Progress, type Scan } from "@web/habits/transfer";
import { loadCrypto } from "@web/habits/vault";
import { Dialog } from "@web/routes/home/Dialog";
import type { Encryption } from "@web/routes/home/useHabits";
import { type FormEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";

type Code = typeof import("qrcode.react").QRCodeSVG;
type Frame = Exclude<Progress, "finishing"> & { Code: Code };

function TransferCode({ frame }: { frame: Frame }) {
  const now = useClock(true);
  if ("waitUntil" in frame) {
    return (
      <p>
        Another device is waiting. A new code will appear here in{" "}
        {Math.max(0, Math.ceil((frame.waitUntil - now) / 1000))} seconds.
      </p>
    );
  }
  const seconds = Math.ceil((frame.expiresAt - now) / 1000);
  return seconds > 0 ? (
    <>
      <p>On your unlocked device, open Settings and choose Scan QR Code. Keep this code private.</p>
      <frame.Code
        value={frame.qr}
        title="Scan to unlock this device"
        size={288}
        marginSize={4}
        style={{ width: "100%", maxWidth: 288, height: "auto", justifySelf: "center" }}
      />
      <small>Waiting for approval. Code expires in {seconds} seconds.</small>
    </>
  ) : (
    <p>This code has expired.</p>
  );
}

function Finishing() {
  return (
    <dialog
      className="dialog"
      aria-label="Unlocking Habits"
      closedby="none"
      onCancel={(event) => event.preventDefault()}
      ref={(modal) => {
        modal?.showModal();
        return () => modal?.close();
      }}
    >
      <p className="dialog-body account-stack" role="status">
        Finishing unlock…
      </p>
    </dialog>
  );
}

export function ReceiveTransfer({
  encryption,
  disabled,
}: {
  encryption: Encryption;
  disabled: boolean;
}) {
  const active = useRef<AbortController | null>(null);
  const [frame, setFrame] = useState<Frame | "finishing">();
  const action = useAccountAction();

  async function start(signal: AbortSignal) {
    const cancel = new AbortController();
    active.current = cancel;
    const lifetime = AbortSignal.any([signal, cancel.signal]);
    try {
      const { QRCodeSVG } = await import("qrcode.react");
      if (lifetime.aborted) return;
      const show = (progress: Progress) => {
        if (lifetime.aborted) return;
        if (progress === "finishing") {
          active.current = null;
          // Remove the QR and cancellation controls before the first storage write.
          flushSync(() => setFrame("finishing"));
          return;
        }
        setFrame({ ...progress, Code: QRCodeSVG });
      };
      const problem = await encryption.run((store, vault) =>
        store.secure(() => vault.receiveTransfer(show, lifetime))
      );
      if (problem && !lifetime.aborted) throw new AccountError(problem);
    } finally {
      active.current = null;
      if (!signal.aborted) setFrame(undefined);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled || action.busy}
        onClick={() => void action.run(start)}
      >
        Unlock With Another Device
      </button>
      <AccountProblem message={action.error} />
      {frame === "finishing" ? (
        <Finishing />
      ) : (
        action.pending && (
          <Dialog title="Unlock With Another Device" close={() => active.current?.abort()}>
            <div className="dialog-body account-stack">
              {frame ? (
                <TransferCode frame={frame} />
              ) : (
                <p role="status">Preparing a private QR code…</p>
              )}
              <button type="button" onClick={() => active.current?.abort()}>
                Cancel
              </button>
            </div>
          </Dialog>
        )
      )}
    </>
  );
}

/** Scan only the live camera preview. Stop the camera before looking up the offer. */
async function scanCode(video: HTMLVideoElement, signal: AbortSignal) {
  const { default: decode } = await import("jsqr");
  signal.throwIfAborted();
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || !navigator.mediaDevices?.getUserMedia)
    throw new AccountError(
      "A camera is unavailable here. Use your recovery key on the new device."
    );
  const stream = await navigator.mediaDevices
    .getUserMedia({
      video: { facingMode: { ideal: "environment" } },
    })
    .catch(() => {
      throw new AccountError(
        "Allow camera access to scan, or use your recovery key on the new device."
      );
    });
  const stop = () => {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };
  signal.addEventListener("abort", stop, { once: true });
  try {
    signal.throwIfAborted();
    video.srcObject = stream;
    await video.play();
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
        const size = Math.min(video.videoWidth, video.videoHeight);
        const width = Math.min(size, 640);
        if (canvas.width !== width || canvas.height !== width) canvas.width = canvas.height = width;
        context.drawImage(
          video,
          (video.videoWidth - size) / 2,
          (video.videoHeight - size) / 2,
          size,
          size,
          0,
          0,
          width,
          width
        );
        const frame = context.getImageData(0, 0, width, width);
        const found = decode(frame.data, width, width, { inversionAttempts: "dontInvert" });
        if (found) return found.data;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new AccountError("The camera timed out. Try scanning again.");
  } finally {
    signal.removeEventListener("abort", stop);
    stop();
  }
}

export function ApproveTransfer({
  account,
  encryption,
  close,
}: {
  account: NonNullable<Account>;
  encryption: Encryption;
  close: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [scan, setScan] = useState<Scan>();
  const [stepUp, setStepUp] = useState(false);
  const [canUseKey, setCanUseKey] = useState(false);
  const [approved, setApproved] = useState(false);
  const action = useAccountAction();

  async function read(signal: AbortSignal) {
    if (!video.current) return;
    const text = await scanCode(video.current, signal);
    const offer = await inspectScan(account, await loadCrypto(), text, signal);
    if (!signal.aborted) setScan(offer);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!scan) return;
    const code = stepUp ? String(new FormData(event.currentTarget).get("code")) : undefined;
    void action.run(async (signal) => {
      let needsCode = false;
      const problem = await encryption.run((store, vault) =>
        store.secure(async () => {
          try {
            await vault.approveTransfer(scan, signal, code);
          } catch (error) {
            needsCode = error instanceof AccountError && error.code === "STEP_UP_REQUIRED";
            throw error;
          }
          if (!signal.aborted) {
            setScan(undefined);
            setApproved(true);
          }
        })
      );
      if (signal.aborted) return;
      if (needsCode) {
        setStepUp(true);
        setCanUseKey(await hasSecurityKey(account.request, signal).catch(() => false));
      } else if (problem) throw new AccountError(problem);
    });
  }

  return (
    <form className="dialog-body encryption-step" method="post" onSubmit={submit}>
      {approved ? (
        <p role="status">Approved. Check that Habits opens on your other device.</p>
      ) : scan ? (
        <>
          <p>
            Allow the device in front of you to open the encrypted habits of {account.username} on{" "}
            {location.host}?
          </p>
          <p>Only approve a device you control. Signing it out later cannot take back the key.</p>
          {stepUp && (
            <>
              <label>
                Authenticator or Recovery Code
                <input name="code" autoComplete="one-time-code" required />
              </label>
              {canUseKey && (
                <button
                  type="button"
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async (signal) => {
                      await securityKeyStepUp(account.request, signal);
                      if (!signal.aborted) setStepUp(false);
                    })
                  }
                >
                  Verify With a Security Key
                </button>
              )}
            </>
          )}
          <button type="submit" className="primary" disabled={action.busy}>
            Approve Device
          </button>
        </>
      ) : (
        <>
          <p>
            Choose Unlock With Another Device on your new device. Scan its screen directly. Never
            scan a code someone sent you.
          </p>
          <video
            ref={video}
            playsInline
            muted
            hidden={!action.pending}
            aria-label="Camera preview"
            style={{ width: "100%", aspectRatio: "1", objectFit: "cover" }}
          />
          <button type="button" disabled={action.busy} onClick={() => void action.run(read)}>
            {action.pending ? "Scanning…" : "Open Camera"}
          </button>
        </>
      )}
      <AccountProblem message={action.error} />
      <button type="button" onClick={close}>
        {approved ? "Done" : "Cancel"}
      </button>
    </form>
  );
}
