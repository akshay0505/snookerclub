"use client";

import { formatPaise } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { SlidersHorizontal, Ticket } from "lucide-react";
import { useState } from "react";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { useIdempotencyKey } from "@/lib/idempotency";
import { keys, useMembership, usePlans, useTableTypes } from "@/lib/queries";
import type { Customer, Membership, MembershipPlan } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { Select } from "../ui/select";
import { PageSpinner } from "../ui/spinner";
import { toast } from "../ui/toaster";

export function minutesText(m: number) {
  const h = Math.floor(Math.abs(m) / 60);
  const r = Math.abs(m) % 60;
  const s = h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r} min`;
  return m < 0 ? `−${s}` : s;
}

/** What a plan gives, in one line: "₹1,000 · 5h on Medium · valid 30 days". */
export function planTerms(p: MembershipPlan) {
  return [
    formatPaise(p.pricePaise),
    `${minutesText(p.minutes)} on ${p.tableTypeName ?? "any table"}`,
    p.validityDays ? `valid ${p.validityDays} days` : "never expires",
  ].join(" · ");
}

function useRefreshMembership(customerId: string) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: keys.membership(customerId) });
    qc.invalidateQueries({ queryKey: ["bills"] });
    qc.invalidateQueries({ queryKey: ["membership-summary"] });
    qc.invalidateQueries({ queryKey: keys.board });
  };
}

const USAGE: Record<Membership["usage"][number]["kind"], string> = {
  bill: "Played",
  adjustment: "Removed by admin",
  expiry: "Expired",
  recharge_reversal: "Membership cancelled",
};

/** Membership minutes and their history, on the customer screen. */
export function MembershipPanel({ customer, admin }: { customer: Customer; admin: boolean }) {
  const { data: settings } = useSettings();
  const { data: mb, isPending } = useMembership(customer.id);
  const [dialog, setDialog] = useState<"recharge" | "adjust" | null>(null);
  const tz = settings?.timezone;

  if (isPending || !mb) return <PageSpinner />;

  return (
    <>
      <Card className="grid gap-4 p-5" aria-label="Membership">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Ticket className="size-4" aria-hidden /> Membership minutes
            </p>
            <p
              className={cn("text-4xl font-bold", mb.totalMinutes > 0 && "text-primary")}
              data-testid="membership-minutes"
            >
              {minutesText(mb.totalMinutes)}
            </p>
          </div>
        </div>
        {!!mb.minutes.length && (
          <ul className="grid gap-1 rounded-md bg-muted/60 p-2 text-sm">
            {mb.minutes.map((f) => (
              <li key={f.tableTypeId ?? "any"} className="grid gap-0.5">
                <span className="flex justify-between gap-2">
                  <span className="truncate">{f.tableTypeName ?? "Any table"}</span>
                  <b className="shrink-0 tabular-nums">{minutesText(f.minutes)}</b>
                </span>
                {f.nextExpiry && (
                  <span className="text-xs text-muted-foreground">
                    Next expiry {formatDateTime(f.nextExpiry, tz)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className={cn("grid gap-2", admin && "grid-cols-[1fr_auto]")}>
          <Button
            size="lg"
            disabled={customer.isActive === false}
            onClick={() => setDialog("recharge")}
          >
            <Ticket /> Recharge minutes
          </Button>
          {admin && (
            <Button size="lg" variant="outline" onClick={() => setDialog("adjust")}>
              <SlidersHorizontal /> Adjust
            </Button>
          )}
        </div>
      </Card>

      <section aria-label="Membership history" className="grid gap-2">
        <h2 className="font-semibold">Membership history</h2>
        {!mb.lots.length && !mb.usage.length ? (
          <p className="text-sm text-muted-foreground">No membership yet.</p>
        ) : (
          <ul className="grid gap-2">
            {[
              ...mb.lots.map((l) => ({ at: l.createdAt, key: `l${l.id}`, lot: l })),
              ...mb.usage.map((u) => ({ at: u.createdAt, key: `u${u.id}`, use: u })),
            ]
              .sort((a, b) => b.at.localeCompare(a.at))
              .map((e) => (
                <li key={e.key}>
                  {"lot" in e && e.lot ? (
                    <Card className="flex items-center justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {e.lot.source === "recharge" ? "Recharged" : "Added by admin"}
                          {e.lot.billNumber && (
                            <Link
                              href={`/bills/view/?id=${e.lot.billId}`}
                              className="ml-1 text-primary underline-offset-4 hover:underline"
                            >
                              {e.lot.billNumber}
                            </Link>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {formatDateTime(e.lot.createdAt, tz)} ·{" "}
                          {e.lot.tableTypeName ?? "Any table"}
                          {e.lot.expiresAt
                            ? ` · expires ${formatDateTime(e.lot.expiresAt, tz)}`
                            : " · no expiry"}
                          {e.lot.reason ? ` · ${e.lot.reason}` : ""}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-bold tabular-nums text-primary">
                          +{minutesText(e.lot.minutesGranted)}
                        </p>
                        <Badge variant={e.lot.status === "active" ? "default" : "muted"}>
                          {e.lot.status === "active"
                            ? `${minutesText(e.lot.minutesRemaining)} left`
                            : e.lot.status}
                        </Badge>
                      </div>
                    </Card>
                  ) : "use" in e && e.use ? (
                    <Card className="flex items-center justify-between gap-3 p-3">
                      <div className="min-w-0">
                        <p className="font-medium">
                          {USAGE[e.use.kind]}
                          {e.use.billNumber && (
                            <Link
                              href={`/bills/view/?id=${e.use.billId}`}
                              className="ml-1 text-primary underline-offset-4 hover:underline"
                            >
                              {e.use.billNumber}
                            </Link>
                          )}
                        </p>
                        <p className="truncate text-xs text-muted-foreground">
                          {formatDateTime(e.use.createdAt, tz)} ·{" "}
                          {e.use.tableTypeName ?? "Any table"}
                          {e.use.reason ? ` · ${e.use.reason}` : ""}
                          {e.use.restoredAt ? " · given back" : ""}
                        </p>
                      </div>
                      <p
                        className={cn(
                          "shrink-0 font-bold tabular-nums",
                          e.use.restoredAt && "text-muted-foreground line-through",
                        )}
                      >
                        −{minutesText(e.use.minutes)}
                      </p>
                    </Card>
                  ) : null}
                </li>
              ))}
          </ul>
        )}
      </section>

      {dialog === "recharge" && (
        <RechargeDialog customer={customer} onClose={() => setDialog(null)} />
      )}
      {dialog === "adjust" && (
        <MinutesAdjustDialog customer={customer} onClose={() => setDialog(null)} />
      )}
    </>
  );
}

/** Sell a plan: take cash or UPI, the customer gets the plan's minutes. */
export function RechargeDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const refresh = useRefreshMembership(customer.id);
  const { data: plans, isPending } = usePlans();
  const active = (plans ?? []).filter((p) => p.isActive);
  const [planId, setPlanId] = useState<string | null>(null);
  const chosen = active.find((p) => p.id === planId);
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [reference, setReference] = useState("");
  const body = { planId, method, reference: reference.trim() || null };
  const idem = useIdempotencyKey(body);

  const save = useMutation({
    mutationFn: () =>
      api<{ lot: { minutes: number } }>(`/customers/${customer.id}/recharge`, {
        method: "POST",
        body,
        idempotencyKey: idem.key,
      }),
    onSuccess: (r) => {
      refresh();
      toast.success(`Recharged. ${customer.name} got ${minutesText(r.lot.minutes)}`);
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent title={`Recharge minutes · ${customer.name}`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {isPending ? (
            <PageSpinner />
          ) : !active.length ? (
            <p className="text-sm text-muted-foreground">
              No membership plans yet. An admin can add them under More → Plans.
            </p>
          ) : (
            <div className="grid gap-2" role="radiogroup" aria-label="Plan">
              {active.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="radio"
                  aria-checked={planId === p.id}
                  onClick={() => setPlanId(p.id)}
                  className={cn(
                    "grid gap-0.5 rounded-md border p-3 text-left transition-colors",
                    planId === p.id ? "border-primary bg-accent" : "hover:bg-muted",
                  )}
                >
                  <span className="font-semibold">{p.name}</span>
                  <span className="text-sm text-muted-foreground">{planTerms(p)}</span>
                </button>
              ))}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Method">
            {(["cash", "upi"] as const).map((m) => (
              <Button
                key={m}
                type="button"
                role="radio"
                aria-checked={method === m}
                variant={method === m ? "default" : "outline"}
                onClick={() => setMethod(m)}
              >
                {m === "cash" ? "Cash" : "UPI"}
              </Button>
            ))}
          </div>
          {method === "upi" && (
            <Field label="UPI reference (optional)" htmlFor="recharge-ref">
              <Input
                id="recharge-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                maxLength={60}
              />
            </Field>
          )}
          {chosen && (
            <p className="rounded-md bg-accent px-3 py-2 text-sm" role="note">
              Take <b>{formatPaise(chosen.pricePaise)}</b> by {method === "cash" ? "cash" : "UPI"}.{" "}
              {customer.name} gets <b>{minutesText(chosen.minutes)}</b> to play on{" "}
              {chosen.tableTypeName ?? "any table"}
              {chosen.validityDays ? `, valid ${chosen.validityDays} days` : ""}.
            </p>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button
            type="submit"
            size="lg"
            loading={save.isPending}
            disabled={!chosen || save.isPending}
          >
            Recharge {chosen ? formatPaise(chosen.pricePaise) : ""}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Admin: add or remove minutes, with a reason. */
export function MinutesAdjustDialog({
  customer,
  onClose,
}: {
  customer: Customer;
  onClose: () => void;
}) {
  const refresh = useRefreshMembership(customer.id);
  const { data: types } = useTableTypes();
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [minutes, setMinutes] = useState("");
  const [typeId, setTypeId] = useState("");
  const [days, setDays] = useState("");
  const [reason, setReason] = useState("");
  const mins = /^\d+$/.test(minutes.trim()) ? Number(minutes) : null;
  const validDays = days.trim() ? (/^\d+$/.test(days.trim()) ? Number(days) : NaN) : null;
  const daysBad = Number.isNaN(validDays) || validDays === 0;
  const ok = reason.trim().length > 0 && !!mins && !daysBad;

  const save = useMutation({
    mutationFn: () =>
      api(`/customers/${customer.id}/membership/adjustments`, {
        method: "POST",
        body: {
          deltaMinutes: (direction === "add" ? 1 : -1) * (mins ?? 0),
          tableTypeId: typeId || null,
          validityDays: direction === "add" ? validDays : null,
          reason: reason.trim(),
        },
      }),
    onSuccess: () => {
      refresh();
      toast.success("Minutes updated");
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent title={`Adjust minutes · ${customer.name}`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Direction">
            {(["add", "remove"] as const).map((d) => (
              <Button
                key={d}
                type="button"
                role="radio"
                aria-checked={direction === d}
                variant={direction === d ? "default" : "outline"}
                onClick={() => setDirection(d)}
              >
                {d === "add" ? "Add" : "Remove"}
              </Button>
            ))}
          </div>
          <Field label="Minutes" htmlFor="adj-minutes">
            <Input
              id="adj-minutes"
              inputMode="numeric"
              value={minutes}
              onChange={(e) => setMinutes(e.target.value)}
              maxLength={6}
            />
          </Field>
          <Field label="Table type" htmlFor="adj-type">
            <Select id="adj-type" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">Any table</option>
              {(types ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
          {direction === "add" && (
            <Field
              label="Valid for days (empty = never expire)"
              htmlFor="adj-days"
              error={daysBad ? "Whole days, 1 or more" : undefined}
            >
              <Input
                id="adj-days"
                inputMode="numeric"
                value={days}
                onChange={(e) => setDays(e.target.value)}
                maxLength={4}
              />
            </Field>
          )}
          <Field label="Reason" htmlFor="adj-reason">
            <Input
              id="adj-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={200}
              required
            />
          </Field>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button type="submit" size="lg" loading={save.isPending} disabled={!ok || save.isPending}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
