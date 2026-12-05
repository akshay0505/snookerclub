"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthGate } from "@/components/auth-gate";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { toast } from "@/components/ui/toaster";
import { api, ApiError } from "@/lib/api";
import { meKey, useLogout, useMe } from "@/lib/auth";
import type { Me } from "@/lib/types";

function ChangePasswordForm() {
  const { data: me } = useMe();
  const router = useRouter();
  const qc = useQueryClient();
  const logout = useLogout();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const forced = !!me?.mustChangePassword;
  const mismatch = confirm.length > 0 && next !== confirm;

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== confirm) return;
    setError(null);
    setBusy(true);
    try {
      const { user } = await api<{ user: Me }>("/auth/change-password", {
        method: "POST",
        body: { currentPassword: current, newPassword: next },
      });
      qc.setQueryData(meKey, user);
      toast.success("Password changed");
      router.replace("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Something went wrong. Please try again.");
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <Card className="w-full max-w-sm p-6">
        <div className="mb-6 flex flex-col items-center gap-2 text-center">
          <Logo className="size-12" />
          <h1 className="text-xl font-bold">
            {forced ? "Set your own password" : "Change password"}
          </h1>
          <p className="text-sm text-muted-foreground">
            {forced
              ? "You logged in with a temporary password. Choose a new one to continue."
              : "Other devices will be logged out."}
          </p>
        </div>
        <form onSubmit={onSubmit} className="grid gap-4">
          <Field label={forced ? "Temporary password" : "Current password"} htmlFor="current">
            <Input
              id="current"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              required
            />
          </Field>
          <Field
            label="New password"
            htmlFor="new"
            hint="At least 8 characters. Avoid common passwords."
          >
            <Input
              id="new"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              minLength={8}
              required
            />
          </Field>
          <Field
            label="Confirm new password"
            htmlFor="confirm"
            error={mismatch ? "Passwords do not match" : undefined}
          >
            <Input
              id="confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              aria-invalid={mismatch}
              onChange={(e) => setConfirm(e.target.value)}
              required
            />
          </Field>
          {error && (
            <p
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
              role="alert"
            >
              {error}
            </p>
          )}
          <Button
            type="submit"
            size="lg"
            loading={busy}
            disabled={!current || next.length < 8 || next !== confirm}
          >
            Save new password
          </Button>
          {forced ? (
            <Button type="button" variant="ghost" onClick={() => logout.mutate()}>
              Log out
            </Button>
          ) : (
            <Button type="button" variant="ghost" onClick={() => router.back()}>
              Cancel
            </Button>
          )}
        </form>
      </Card>
    </main>
  );
}

export default function ChangePasswordPage() {
  return (
    <AuthGate allowPendingPasswordChange>
      <ChangePasswordForm />
    </AuthGate>
  );
}
