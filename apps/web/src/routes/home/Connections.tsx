import { type AccessTokenResponse, accessTokenListBodySchema, authRoutes } from "@rsauth/contracts";
import type { Account } from "@web/auth/AccountGate";
import { useEffect, useState } from "react";

export default function Connections({
  account,
  available,
}: {
  account: NonNullable<Account>;
  available: boolean;
}) {
  const [items, setItems] = useState<AccessTokenResponse[]>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      if (retry) setError("");
      const response = await account.request(`/api${authRoutes.accessTokens}`, { signal });
      if (response.status === 404) return;
      const { items } = accessTokenListBodySchema.parse(await response.json());
      if (!signal.aborted) setItems(items.filter((item) => item.scopes.includes("read")));
    }
    read().catch(() => {
      if (!signal.aborted) setError("Habits could not load your connections.");
    });
    return () => controller.abort();
  }, [account, retry]);

  async function disconnect(id: string) {
    setBusy(true);
    setError("");
    try {
      const response = await account.request(`/api${authRoutes.accessToken(id)}`, {
        method: "DELETE",
      });
      if (!response.ok && response.status !== 404) throw new Error("Disconnect failed.");
      setItems((items) => items?.filter((item) => item.id !== id));
    } catch {
      setError("Habits could not confirm the disconnection.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error && (
        <div role="alert">
          {error}{" "}
          <button type="button" onClick={() => setRetry(retry + 1)}>
            Retry
          </button>
        </div>
      )}
      {items && !available && (
        <p className="notes">
          AI apps cannot read your habits while only your devices can open them.
        </p>
      )}
      {items && available && (
        <p className="notes">
          For read-only access, add this MCP address in your AI app.{" "}
          <code style={{ overflowWrap: "anywhere" }}>{location.origin}/api/v1/mcp</code>
        </p>
      )}
      {items?.map((item) => (
        <div className="setting" key={item.id}>
          <span>
            {item.name}
            <small>Read only · Expires {new Date(item.expiresAt).toLocaleDateString()}</small>
          </span>
          <div>
            <button type="button" disabled={busy} onClick={() => disconnect(item.id)}>
              Disconnect
            </button>
          </div>
        </div>
      ))}
    </>
  );
}
