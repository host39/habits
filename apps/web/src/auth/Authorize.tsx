import { errorResponseSchema } from "@rsauth/contracts";
import logo from "@web/assets/images/habits-icon.svg";
import type { Account } from "@web/auth/AccountGate";
import { PageTitle } from "@web/components/Layout/PageTitle";
import { type SubmitEvent, useState } from "react";

function connection() {
  const params = new URLSearchParams(location.search);
  const fields = Object.fromEntries(params);
  if (params.size !== Object.keys(fields).length) return;
  try {
    const url = new URL(fields.redirect_uri);
    if (url.protocol === "https:" || url.protocol === "http:")
      return { fields, origin: url.origin };
  } catch {
    return;
  }
}

export function Authorize({ account }: { account: NonNullable<Account> }) {
  const [request] = useState(connection);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function refused(status: number, result: unknown) {
    const refusal = errorResponseSchema.safeParse(result).data;
    if (refusal?.code === "REAUTH_REQUIRED") return setConfirm(true);
    if (refusal?.code === "VAULT_CLOSED") {
      return setError(
        "Only your devices can open this account. The hosted connector needs server access."
      );
    }
    setError(
      status === 404
        ? "This server has no hosted connector or your account is not set up yet."
        : (refusal?.error ?? "Habits could not connect this app.")
    );
  }

  async function approve(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request || busy) return;
    const form = event.currentTarget;
    setBusy(true);
    setError("");
    try {
      if (confirm) {
        const password = String(new FormData(form).get("password"));
        form.reset();
        await account.confirm(password);
      }
      const response = await account.request("/api/v1/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.fields),
      });
      const result = await response.json();
      if (!response.ok) {
        refused(response.status, result);
        return;
      }
      const target = new URL(result.redirect);
      if (target.origin !== request.origin) throw new Error("Unexpected callback.");
      location.replace(target.href);
    } catch {
      setError(
        confirm
          ? "Check your password and try again."
          : "Habits could not connect this app. Please try again."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="app account-page" data-theme="Match System">
      <PageTitle page="Connect an App" />
      <div>
        <div className="brand">
          <img src={logo} alt="" />
          Habits
        </div>
        <h1>Connect an App</h1>
        {request ? (
          <form onSubmit={approve}>
            <p>
              Allow{" "}
              <strong dir="ltr" style={{ overflowWrap: "anywhere" }}>
                {request.origin}
              </strong>{" "}
              to search habits and read completion summaries for <strong>{account.username}</strong>
              ?
            </p>
            <p>
              Only approve an address you trust. Access lasts up to 30 days. You can disconnect the
              app in Settings under Linked Apps.
            </p>
            {confirm && (
              <label>
                Confirm Your Password
                <input
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  readOnly={busy}
                />
              </label>
            )}
            {error && <p role="alert">{error}</p>}
            <button className="primary" type="submit" disabled={busy}>
              Allow Read-Only Access
            </button>
          </form>
        ) : (
          <p role="alert">This connection request is invalid. Start again in the app.</p>
        )}
        <button type="button" disabled={busy} onClick={() => location.replace("/")}>
          Cancel
        </button>
      </div>
    </main>
  );
}
