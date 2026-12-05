"use client";

import { useMe } from "@/lib/auth";
import type { Role } from "@/lib/types";
import { Forbidden } from "./forbidden";
import { PageSpinner } from "./ui/spinner";

/** Client-side convenience only. The API is the real lock. */
export function RequireRole({ roles, children }: { roles: Role[]; children: React.ReactNode }) {
  const { data: me, isPending } = useMe();
  if (isPending) return <PageSpinner />;
  if (!me || !roles.includes(me.role)) return <Forbidden />;
  return <>{children}</>;
}
