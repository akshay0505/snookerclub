"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { FlaskConical, Pencil, Plus, Tag } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { describeRule, type DiscountRuleView } from "@/components/discounts/describe";
import { discountsKey, RuleDialog } from "@/components/discounts/rule-dialog";
import { RequireRole } from "@/components/require-role";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { useTables, useTableTypes } from "@/lib/queries";

const STATUS = {
  active: { label: "Active", variant: "default" },
  scheduled: { label: "Scheduled", variant: "warning" },
  expired: { label: "Expired", variant: "muted" },
  off: { label: "Off", variant: "muted" },
} as const;

function DiscountsScreen() {
  const qc = useQueryClient();
  const { data: types } = useTableTypes();
  const { data: tables } = useTables(true);
  const { data, isPending, error } = useQuery({
    queryKey: discountsKey,
    queryFn: async () => (await api<{ items: DiscountRuleView[] }>("/discounts")).items,
  });
  const [editing, setEditing] = useState<DiscountRuleView | "new" | null>(null);
  const toggle = useMutation({
    mutationFn: (id: string) => api(`/discounts/${id}/toggle`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: discountsKey });
      qc.invalidateQueries({ queryKey: ["board"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });
  const names = {
    types: new Map((types ?? []).map((t) => [t.id, t.name])),
    tables: new Map((tables ?? []).map((t) => [t.id, t.name])),
  };

  return (
    <>
      <PageHeader
        title="Discounts"
        text="Time and table offers. The single best matching offer applies to table time automatically."
        action={
          <div className="flex gap-2">
            <Link
              href="/admin/discounts/simulate/"
              className={buttonVariants({ variant: "outline" })}
            >
              <FlaskConical /> Simulator
            </Link>
            <Button onClick={() => setEditing("new")}>
              <Plus /> New discount
            </Button>
          </div>
        }
      />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : !data.length ? (
        <EmptyState
          icon={Tag}
          title="No discounts yet"
          text="Add your happy-hour and table offers here."
        />
      ) : (
        <ul className="grid gap-2 lg:grid-cols-2">
          {data.map((d) => (
            <li key={d.id}>
              <Card className="grid gap-2 p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-semibold">
                      {d.name}
                      {d.status && (
                        <Badge variant={STATUS[d.status].variant}>{STATUS[d.status].label}</Badge>
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">{describeRule(d, names)}</p>
                  </div>
                  <Switch
                    aria-label={`${d.name} on or off`}
                    checked={d.isActive}
                    disabled={toggle.isPending}
                    onCheckedChange={() => toggle.mutate(d.id)}
                  />
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  className="justify-self-start"
                  onClick={() => setEditing(d)}
                >
                  <Pencil /> Edit
                </Button>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <RuleDialog rule={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

export default function DiscountsPage() {
  return (
    <RequireRole roles={["admin"]}>
      <DiscountsScreen />
    </RequireRole>
  );
}
