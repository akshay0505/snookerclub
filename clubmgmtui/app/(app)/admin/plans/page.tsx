"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgePercent, Pencil, Plus, TimerOff } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { PlanDialog } from "@/components/customers/plan-dialog";
import { minutesText, planTerms } from "@/components/customers/membership-panel";
import { RequireRole } from "@/components/require-role";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSpinner } from "@/components/ui/spinner";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { keys, usePlans } from "@/lib/queries";
import type { MembershipPlan } from "@/lib/types";

interface MembershipSummary {
  membersWithMinutes: number;
  minutesOutstanding: number;
  minutesExpiringIn7Days: number;
}

function Summary() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["membership-summary"],
    queryFn: () => api<MembershipSummary>("/memberships/summary"),
  });
  const expire = useMutation({
    mutationFn: () =>
      api<{ lots: number; minutes: number }>("/memberships/expire", { method: "POST" }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["membership-summary"] });
      qc.invalidateQueries({ queryKey: ["membership"] });
      toast.success(r.minutes ? `${minutesText(r.minutes)} expired` : "Nothing due to expire");
    },
    onError: (e) => toast.error(errorText(e)),
  });
  if (!data) return null;
  return (
    <Card
      className="grid gap-3 p-4 sm:grid-cols-[1fr_1fr_auto] sm:items-center"
      aria-label="Membership totals"
    >
      <div>
        <p className="text-xs text-muted-foreground">Unused minutes (owed to members)</p>
        <p className="text-2xl font-bold">{minutesText(data.minutesOutstanding)}</p>
        <p className="text-xs text-muted-foreground">
          {data.membersWithMinutes} {data.membersWithMinutes === 1 ? "member" : "members"}
        </p>
      </div>
      <div>
        <p className="text-xs text-muted-foreground">Expiring in the next 7 days</p>
        <p className="text-2xl font-bold">{minutesText(data.minutesExpiringIn7Days)}</p>
      </div>
      <Button
        variant="outline"
        size="sm"
        loading={expire.isPending}
        onClick={() => expire.mutate()}
      >
        <TimerOff /> Run expiry now
      </Button>
    </Card>
  );
}

function PlansScreen() {
  const qc = useQueryClient();
  const { data, isPending, error } = usePlans();
  const [editing, setEditing] = useState<MembershipPlan | "new" | null>(null);
  const toggle = useMutation({
    mutationFn: (p: MembershipPlan) =>
      api(`/membership-plans/${p.id}`, { method: "PATCH", body: { isActive: !p.isActive } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.plans }),
    onError: (e) => toast.error(errorText(e)),
  });

  return (
    <>
      <PageHeader
        title="Membership plans"
        text="What customers can buy: minutes to play on a table type, valid for some days. Staff apply them when closing a table."
        action={
          <Button onClick={() => setEditing("new")}>
            <Plus /> New plan
          </Button>
        }
      />
      <div className="grid gap-4">
        <Summary />
        {isPending ? (
          <PageSpinner />
        ) : error ? (
          <p className="text-destructive">{errorText(error)}</p>
        ) : !data.length ? (
          <EmptyState
            icon={BadgePercent}
            title="No plans yet"
            text="Add plans like ₹1,000 for 5 hours on Medium tables, valid 30 days."
          />
        ) : (
          <ul className="grid gap-2 lg:grid-cols-2">
            {data.map((p) => (
              <li key={p.id}>
                <Card className="grid gap-2 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        {p.name}
                        {!p.isActive && <Badge variant="muted">Off</Badge>}
                      </p>
                      <p className="text-sm text-muted-foreground">{planTerms(p)}</p>
                    </div>
                    <Switch
                      aria-label={`${p.name} on or off`}
                      checked={p.isActive}
                      disabled={toggle.isPending}
                      onCheckedChange={() => toggle.mutate(p)}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    className="justify-self-start"
                    onClick={() => setEditing(p)}
                  >
                    <Pencil /> Edit
                  </Button>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </div>
      {editing && (
        <PlanDialog plan={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
    </>
  );
}

export default function PlansPage() {
  return (
    <RequireRole roles={["admin"]}>
      <PlansScreen />
    </RequireRole>
  );
}
