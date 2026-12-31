import type { EmailStartResponse } from "@rsauth/contracts";

export type MailCodeProof = { email: string; code: string; request: string };
export type MailCodeRequest = { request: string; sent: number; expires: number };
export type MailCodeState = { email: string; requests: MailCodeRequest[] };

export function rememberMailCode(
  email: string,
  response: EmailStartResponse,
  previous?: MailCodeState
): MailCodeState {
  const sent = Date.now();
  const active =
    previous?.email === email ? previous.requests.filter((entry) => entry.expires > sent) : [];
  return {
    email,
    requests: [
      { request: response.request, sent, expires: sent + response.expiresInSecs * 1000 },
      ...active,
    ],
  };
}
