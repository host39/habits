import type { UserResponse } from "@rsauth/contracts";
import type { AccountConfirmation } from "@web/auth/client";
import { DefaultLoading } from "@web/components/Suspense/DefaultLoading";
import { lazy, type ReactNode, Suspense } from "react";

export type Account =
  | (Pick<UserResponse, "id" | "username" | "displayName"> & {
      typedUsername: string;
      email?: string;
      verifyAddress: (
        email: string,
        confirmation: AccountConfirmation,
        signal: AbortSignal
      ) => Promise<void>;
      confirmAddress: (code: string, signal: AbortSignal) => Promise<string | undefined>;
      removeAddress: (confirmation: AccountConfirmation, signal: AbortSignal) => Promise<void>;
      signOut: () => void;
      /** Ends this tab's session after RSAuth reports the kept sign-in ended. */
      end: () => void;
      request: (path: string, init?: RequestInit) => Promise<Response>;
      /** What the password gives at sign-in to unlock encrypted habits, the current one first. */
      exportKeys: Uint8Array[];
      /** Signs in again with the password, which the server asks for before encryption starts. */
      confirm: (password: string) => Promise<void>;
      /** Confirms the password within the existing session before enrolling a factor. */
      confirmPassword: (password: string, signal: AbortSignal) => Promise<void>;
      changePassword: (
        current: string,
        next: string,
        factor: string | undefined,
        signal: AbortSignal
      ) => Promise<void>;
    })
  | null;

export type AccountProps = { children: (account: Account) => ReactNode };

const Hosted = import.meta.env.HABITS_SERVER ? lazy(() => import("@web/auth/Hosted")) : null;

export function AccountGate({ children }: AccountProps) {
  if (!Hosted) return children(null);
  return (
    <Suspense fallback={<DefaultLoading />}>
      <Hosted>{children}</Hosted>
    </Suspense>
  );
}
