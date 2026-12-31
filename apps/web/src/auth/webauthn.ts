import {
  bindToServer,
  webauthnAuthenticationSchema,
  webauthnRegistrationSchema,
} from "@rsauth/contracts";

export function supportsSecurityKeys() {
  return (
    window.isSecureContext &&
    typeof PublicKeyCredential !== "undefined" &&
    typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function" &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function" &&
    typeof PublicKeyCredential.prototype.toJSON === "function"
  );
}

async function forThisServer<T extends { challenge: string }>(options: T, signal: AbortSignal) {
  if (!supportsSecurityKeys()) throw new Error("This browser does not support security keys.");
  const challenge = await bindToServer(location.origin, options.challenge);
  signal.throwIfAborted();
  return { ...options, challenge };
}

export async function createSecurityCredential(
  options: Parameters<typeof PublicKeyCredential.parseCreationOptionsFromJSON>[0],
  signal: AbortSignal
) {
  const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(
    await forThisServer(options, signal)
  );
  const credential = await navigator.credentials.create({ publicKey, signal });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("No security key was added.");
  signal.throwIfAborted();
  return webauthnRegistrationSchema.parse(credential.toJSON());
}

export async function getSecurityCredential(
  options: Parameters<typeof PublicKeyCredential.parseRequestOptionsFromJSON>[0],
  signal: AbortSignal
) {
  const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
    await forThisServer(options, signal)
  );
  const credential = await navigator.credentials.get({ publicKey, signal });
  if (!(credential instanceof PublicKeyCredential)) throw new Error("No security key answered.");
  signal.throwIfAborted();
  return webauthnAuthenticationSchema.parse(credential.toJSON());
}
