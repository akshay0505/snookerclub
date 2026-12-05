"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ClipboardList } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { RequireRole } from "@/components/require-role";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PageSpinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/auth";
import type { AuditEntry, User } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

const ACTION_LABELS: Record<string, string> = {
  "user.create": "Created user",
  "user.update": "Edited user",
  "user.reset_password": "Reset password",
  "user.password_changed": "Changed own password",
  "settings.update": "Changed settings",
  "auth.refresh_reuse_detected": "Suspicious login reuse blocked",
};

/** Browser-local date (YYYY-MM-DD) to an ISO instant at local midnight. */
function startOfDay(date: string, addDays = 0) {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() + addDays);
  return d.toISOString();
}

function Changes({ before, after }: { before: unknown; after: unknown }) {
  const b = (before ?? {}) as Record<string, unknown>;
  const a = (after ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(b), ...Object.keys(a)])].filter(
    (k) =>
      !["updatedAt", "createdAt", "id"].includes(k) &&
      JSON.stringify(b[k]) !== JSON.stringify(a[k]),
  );
  if (!keys.length) return null;
  const show = (v: unknown) => (v === undefined || v === null ? "—" : String(v));
  return (
    <ul className="mt-2 grid gap-0.5 text-xs text-muted-foreground">
      {keys.map((k) => (
        <li key={k}>
          <span className="font-medium text-foreground">{k}</span>:{" "}
          {before ? (
            <>
              {show(b[k])} → {show(a[k])}
            </>
          ) : (
            show(a[k])
          )}
        </li>
      ))}
    </ul>
  );
}

function AuditLog() {
  const { data: settings } = useSettings();
  const { data: users } = useQuery({
    queryKey: ["users"],
    queryFn: async () => (await api<{ items: User[] }>("/users")).items,
  });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [userId, setUserId] = useState("");
  const [entityType, setEntityType] = useState("");

  const params = new URLSearchParams({ limit: "30" });
  if (from) params.set("from", startOfDay(from));
  if (to) params.set("to", startOfDay(to, 1));
  if (userId) params.set("userId", userId);
  if (entityType) params.set("entityType", entityType);

  const q = useInfiniteQuery({
    queryKey: ["audit-logs", params.toString()],
    queryFn: ({ pageParam }) =>
      api<{ items: AuditEntry[]; nextCursor: string | null }>(
        `/audit-logs?${params}${pageParam ? `&cursor=${pageParam}` : ""}`,
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <>
      <PageHeader title="Audit log" text="Every change to staff and settings, newest first." />
      <Card className="mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="From" htmlFor="from">
          <Input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor="to">
          <Input id="to" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Done by" htmlFor="user">
          <Select id="user" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Anyone</option>
            {users?.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Type" htmlFor="entity">
          <Select id="entity" value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            <option value="">All</option>
            <option value="user">Users</option>
            <option value="settings">Settings</option>
          </Select>
        </Field>
      </Card>

      {q.isPending ? (
        <PageSpinner />
      ) : q.error ? (
        <p className="text-destructive">{q.error.message}</p>
      ) : !items.length ? (
        <EmptyState
          icon={ClipboardList}
          title="Nothing found"
          text="Try a wider date range or clear the filters."
        />
      ) : (
        <ul className="grid gap-2">
          {items.map((e) => (
            <li key={e.id}>
              <Card className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{ACTION_LABELS[e.action] ?? e.action}</span>
                    <Badge variant="muted">{e.entityType}</Badge>
                  </div>
                  <time className="text-xs text-muted-foreground" dateTime={e.at}>
                    {formatDateTime(e.at, settings?.timezone)}
                  </time>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">
                  by {e.userName ?? "System"}
                  {e.reason ? ` · ${e.reason}` : ""}
                </p>
                <Changes before={e.before} after={e.after} />
              </Card>
            </li>
          ))}
        </ul>
      )}
      {q.hasNextPage && (
        <Button
          variant="outline"
          className="mt-4 self-center"
          loading={q.isFetchingNextPage}
          onClick={() => q.fetchNextPage()}
        >
          Load more
        </Button>
      )}
    </>
  );
}

export default function AuditLogPage() {
  return (
    <RequireRole roles={["admin"]}>
      <AuditLog />
    </RequireRole>
  );
}
