"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { RequireRole } from "@/components/require-role";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api, ApiError } from "@/lib/api";
import { settingsKey, useSettings } from "@/lib/auth";
import type { ClubSettings } from "@/lib/types";

const hourLabel = (h: number) => `${h.toString().padStart(2, "0")}:00`;

function timeZones(current: string) {
  const all =
    typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return all.includes(current) ? all : [current, ...all];
}

function SettingsForm({ initial }: { initial: ClubSettings }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    clubName: initial.clubName,
    timezone: initial.timezone,
    businessDayCutoffHour: initial.businessDayCutoffHour,
    billPrefix: initial.billPrefix,
    allowNegativeStock: initial.allowNegativeStock,
  });
  const changed = (Object.keys(form) as (keyof typeof form)[]).filter(
    (k) => form[k] !== initial[k],
  );

  const save = useMutation({
    mutationFn: () =>
      api<{ settings: ClubSettings }>("/settings", {
        method: "PATCH",
        body: Object.fromEntries(changed.map((k) => [k, form[k]])),
      }),
    onSuccess: ({ settings }) => {
      qc.setQueryData(settingsKey, settings);
      toast.success("Settings saved");
    },
  });
  const issues =
    save.error instanceof ApiError
      ? (save.error.details.issues as { path: string; message: string }[] | undefined)
      : undefined;
  const fieldError = (k: string) => issues?.find((i) => i.path === k)?.message;

  return (
    <Card className="max-w-xl p-5">
      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label="Club name" htmlFor="clubName" error={fieldError("clubName")}>
          <Input
            id="clubName"
            value={form.clubName}
            maxLength={80}
            onChange={(e) => setForm({ ...form, clubName: e.target.value })}
          />
        </Field>
        <Field label="Time zone" htmlFor="timezone" error={fieldError("timezone")}>
          <Select
            id="timezone"
            value={form.timezone}
            onChange={(e) => setForm({ ...form, timezone: e.target.value })}
          >
            {timeZones(form.timezone).map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Business day starts at"
          htmlFor="cutoff"
          hint={`Bills closed before ${hourLabel(form.businessDayCutoffHour)} count toward the previous day.`}
          error={fieldError("businessDayCutoffHour")}
        >
          <Select
            id="cutoff"
            value={form.businessDayCutoffHour}
            onChange={(e) => setForm({ ...form, businessDayCutoffHour: Number(e.target.value) })}
          >
            {Array.from({ length: 24 }, (_, h) => (
              <option key={h} value={h}>
                {hourLabel(h)}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Bill number prefix"
          htmlFor="billPrefix"
          hint="1 to 6 capital letters or digits, e.g. SC"
          error={fieldError("billPrefix")}
        >
          <Input
            id="billPrefix"
            value={form.billPrefix}
            maxLength={6}
            autoCapitalize="characters"
            onChange={(e) => setForm({ ...form, billPrefix: e.target.value.toUpperCase() })}
          />
        </Field>
        <label className="flex min-h-11 items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm font-medium">
          <span>
            Allow selling below zero stock
            <span className="block text-xs font-normal text-muted-foreground">
              When off, a sale that needs more than the shelf count is refused.
            </span>
          </span>
          <input
            type="checkbox"
            className="size-5 shrink-0 accent-[var(--primary)]"
            checked={form.allowNegativeStock}
            onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })}
          />
        </label>
        {save.error && !issues && (
          <p className="text-sm text-destructive" role="alert">
            {save.error.message}
          </p>
        )}
        <Button
          type="submit"
          loading={save.isPending}
          disabled={changed.length === 0}
          className="justify-self-start"
        >
          Save settings
        </Button>
      </form>
    </Card>
  );
}

function SettingsScreen() {
  const { data, isPending, error } = useSettings();
  return (
    <>
      <PageHeader
        title="Settings"
        text="Club-wide settings. Every change is recorded in the audit log."
      />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{error.message}</p>
      ) : (
        <SettingsForm key={data.updatedAt} initial={data} />
      )}
    </>
  );
}

export default function SettingsPage() {
  return (
    <RequireRole roles={["admin"]}>
      <SettingsScreen />
    </RequireRole>
  );
}
