import { type AccessTokenChoice, accessTokenChoiceSchema } from "@rsauth/contracts";
import { AccountError } from "@web/auth/client";
import { AccountField } from "@web/auth/controls";

export function FactorImpact({
  choice,
  selection,
}: {
  choice: boolean;
  selection?: AccessTokenChoice;
}) {
  return (
    <>
      <p>This change signs out your other sessions.</p>
      {choice ? (
        <label>
          Existing AI And Service Connections
          <select name="accessTokens" defaultValue={selection ?? ""} required>
            <option value="" disabled>
              Choose what happens
            </option>
            <option value="end">Disconnect</option>
            <option value="keep">Keep Connected</option>
          </select>
        </label>
      ) : (
        <p>This also disconnects any AI or other apps authorized with an access token.</p>
      )}
    </>
  );
}

export function readTokenChoice(fields: FormData, choice: boolean) {
  if (!choice) return;
  const selected = accessTokenChoiceSchema.safeParse(fields.get("accessTokens"));
  if (!selected.success) throw new AccountError("Choose what happens to existing app connections.");
  return selected.data;
}

export function FactorCodeField({ required }: { required: boolean }) {
  return (
    <AccountField
      label="Authenticator or Recovery Code"
      name="code"
      autoComplete="one-time-code"
      maxLength={32}
      required={required}
    />
  );
}
