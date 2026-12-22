import type { UserResponse } from "@rsauth/contracts";
import { DefaultLoading } from "@web/components/Suspense/DefaultLoading";
import { lazy, type ReactNode, Suspense } from "react";

export type Account =
  | (Pick<UserResponse, "id" | "username" | "displayName"> & {
      signOut: () => void;
      request: (path: string, init?: RequestInit) => Promise<Response>;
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
