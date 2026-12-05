"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useMe } from "@/lib/auth";
import { Button } from "./ui/button";
import { PageSpinner } from "./ui/spinner";

/**
 * Makes sure someone is logged in before showing the app. The API client already
 * redirects to /login/ when the session cannot be refreshed.
 */
export function AuthGate({
  children,
  allowPendingPasswordChange = false,
}: {
  children: React.ReactNode;
  allowPendingPasswordChange?: boolean;
}) {
  const { data: me, isPending, error, refetch } = useMe();
  const router = useRouter();
  const mustChange = !!me?.mustChangePassword && !allowPendingPasswordChange;

  useEffect(() => {
    if (mustChange) router.replace("/change-password/");
  }, [mustChange, router]);

  if (isPending || mustChange) {
    return (
      <div className="flex min-h-dvh">
        <PageSpinner />
      </div>
    );
  }
  if (!me) {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
        <p className="text-muted-foreground">{error?.message ?? "Could not load your account."}</p>
        <Button variant="outline" onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  return <>{children}</>;
}
