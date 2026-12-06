"use client";

import { formatPaise } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { AlarmClock, HandCoins, Phone } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { shortDate, useDash, type CreditOverview, type CreditRow } from "@/lib/dashboard";
import { errorText } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { SettleDialog } from "../customers/credit-dialogs";
import { Badge } from "../ui/badge";
import { Button, buttonVariants } from "../ui/button";
import { Card } from "../ui/card";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { toast } from "../ui/toaster";
import { LineChart } from "./charts";

export const CREDIT_FILTERS = [
  { value: "all", label: "All" },
  { value: "overdue", label: "Overdue" },
  { value: "at_risk", label: "At risk" },
  { value: "near_limit", label: "Near limit" },
  { value: "no_followup", label: "No follow-up" },
] as const;
export type CreditFilter = (typeof CREDIT_FILTERS)[number]["value"];

const BUCKET_TONES = [
  "color-mix(in oklab, var(--series-1) 35%, var(--card))",
  "color-mix(in oklab, var(--series-1) 60%, var(--card))",
  "color-mix(in oklab, var(--series-1) 80%, var(--card))",
  "var(--series-1)",
];

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-lg font-bold tabular-nums">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function FollowupDialog({ row, onClose }: { row: CreditRow; onClose: () => void }) {
  const qc = useQueryClient();
  const [note, setNote] = useState(row.followup?.note ?? "");
  const [date, setDate] = useState(row.followup?.promisedOn ?? "");
  const save = useMutation({
    mutationFn: () =>
      api("/dashboard/credit/followups", {
        method: "POST",
        body: { customerId: row.customerId, note: note.trim(), promisedOn: date || null },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success("Follow-up saved");
      onClose();
    },
  });
  const done = useMutation({
    mutationFn: () =>
      api(`/dashboard/credit/followups/${row.followup!.id}`, {
        method: "PATCH",
        body: { status: "done" },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      toast.success("Follow-up done");
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Follow-up · ${row.name}`}
        description={`Owes ${formatPaise(row.ageing.duePaise)}`}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Note" htmlFor="fu-note">
            <Input
              id="fu-note"
              value={note}
              maxLength={300}
              placeholder="Will pay Friday"
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          <Field label="Promised on (optional)" htmlFor="fu-date">
            <Input
              id="fu-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          {(save.error || done.error) && (
            <p className="text-sm text-destructive">{errorText(save.error ?? done.error)}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={save.isPending} disabled={!note.trim()}>
              Save follow-up
            </Button>
            {row.followup && (
              <Button
                type="button"
                variant="outline"
                loading={done.isPending}
                onClick={() => done.mutate()}
              >
                Mark done
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ row, onClose }: { row: CreditRow; onClose: () => void }) {
  const { data } = useDash<{ points: { date: string; balancePaise: number }[] }>(
    `/dashboard/credit/customers/${row.customerId}/history`,
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={row.name} description="Amount owed over time" className="sm:max-w-xl">
        {!data ? (
          <Spinner />
        ) : (
          <div className="grid gap-3">
            <LineChart
              title={`${row.name}: amount owed over time`}
              points={data.points.map((p) => ({
                label: p.date,
                tick: shortDate(p.date),
                value: p.balancePaise,
              }))}
            />
            <Link
              href={`/customers/view/?id=${row.customerId}`}
              className="text-sm text-primary underline"
            >
              Open the customer&apos;s ledger
            </Link>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Row({
  r,
  onSettle,
  onFollowup,
  onHistory,
}: {
  r: CreditRow;
  onSettle: () => void;
  onFollowup: () => void;
  onHistory: () => void;
}) {
  return (
    <li className="grid gap-2 border-b p-3 last:border-0" data-testid="credit-row">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <button type="button" className="text-left" onClick={onHistory}>
          <span className="font-semibold underline-offset-2 hover:underline">{r.name}</span>
          <span className="block text-xs text-muted-foreground">
            Oldest unpaid {r.ageing.oldestUnpaidDate ?? "—"}
            {r.ageing.hasUnknownDate ? " (date unknown)" : ""} · last paid{" "}
            {r.lastPaymentDate ?? "never"} · last visit {r.lastVisitDate ?? "never"}
          </span>
        </button>
        <div className="text-right">
          <p className="font-bold tabular-nums">{formatPaise(r.ageing.duePaise)}</p>
          {r.ageing.overduePaise > 0 && (
            <p className="text-xs text-warning">
              {formatPaise(r.ageing.overduePaise)} overdue · {r.ageing.overdueDays} days
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {r.atRisk && <Badge variant="destructive">At risk</Badge>}
        {r.nearLimit && <Badge variant="warning">{r.limitUsedPercent}% of limit</Badge>}
        {!r.nearLimit && r.limitUsedPercent !== null && (
          <Badge variant="muted">{r.limitUsedPercent}% of limit</Badge>
        )}
        {r.followup && (
          <Badge variant="muted">
            {r.followup.note}
            {r.followup.promisedOn ? ` · ${r.followup.promisedOn}` : ""}
          </Badge>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={onSettle} aria-label={`Settle ${r.name}`}>
          <HandCoins /> Settle
        </Button>
        {r.phone && (
          <a
            href={`tel:${r.phone}`}
            aria-label={`Call ${r.name}`}
            className={buttonVariants({ size: "sm", variant: "outline" })}
          >
            <Phone /> Call
          </a>
        )}
        <Button
          size="sm"
          variant="outline"
          onClick={onFollowup}
          aria-label={`Follow-up for ${r.name}`}
        >
          <AlarmClock /> Follow-up
        </Button>
      </div>
    </li>
  );
}

/** Who owes what, how old it is, and the actions to get it cleared. */
export function CreditCentre({ initialFilter = "all" }: { initialFilter?: CreditFilter }) {
  const [filter, setFilter] = useState<CreditFilter>(initialFilter);
  const [bucket, setBucket] = useState<string | null>(null);
  const [settle, setSettle] = useState<CreditRow | null>(null);
  const [followup, setFollowup] = useState<CreditRow | null>(null);
  const [history, setHistory] = useState<CreditRow | null>(null);
  const overview = useDash<CreditOverview>("/dashboard/credit/overview");
  const q = new URLSearchParams({ filter, ...(bucket ? { bucket } : {}) });
  const list = useDash<{ items: CreditRow[] }>(`/dashboard/credit/customers?${q}`);
  const writeoffs = useDash<{ rule: string; items: (CreditRow & { olderThan180Paise: number })[] }>(
    "/dashboard/credit/writeoff-candidates",
  );
  const o = overview.data;
  const totalBuckets = o ? o.buckets.reduce((s, b) => s + b.amountPaise, 0) : 0;

  return (
    <section id="credit" aria-label="Credit Recovery Centre" className="grid gap-3 scroll-mt-20">
      <h2 className="text-lg font-semibold">Credit Recovery Centre</h2>
      {!o ? (
        <Spinner />
      ) : (
        <Card className="grid gap-4 p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Figure
              label="Total outstanding"
              value={formatPaise(o.totalOutstandingPaise)}
              sub={`${o.customersWithDues} ${o.customersWithDues === 1 ? "customer" : "customers"}`}
            />
            <Figure
              label={`Overdue (over ${o.overdueAfterDays} days)`}
              value={formatPaise(o.overduePaise)}
              sub={`${o.overdueCustomers} ${o.overdueCustomers === 1 ? "customer" : "customers"}`}
            />
            <Figure label="Collected this month" value={formatPaise(o.month.collectedPaise)} />
            <Figure
              label="Given this month"
              value={formatPaise(o.month.givenPaise)}
              sub={
                o.month.collectionRatePercent === null
                  ? undefined
                  : `${o.month.collectionRatePercent}% collected`
              }
            />
          </div>
          {o.target && (
            <div>
              <p className="text-xs text-muted-foreground">
                Target: keep outstanding below {formatPaise(o.target.targetPaise)} ·{" "}
                {o.target.met ? "met" : `${formatPaise(o.target.abovePaise)} above`}
              </p>
              <div className="mt-1 h-2 rounded-full bg-muted">
                <div
                  className={cn("h-2 rounded-full", o.target.met ? "bg-primary" : "bg-warning")}
                  style={{
                    width: `${Math.min(100, (o.totalOutstandingPaise / Math.max(1, o.target.targetPaise)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}
          {totalBuckets > 0 && (
            <div className="grid gap-1.5">
              <p className="text-xs text-muted-foreground">How old the dues are (tap to filter)</p>
              <div
                className="flex h-6 gap-0.5 overflow-hidden rounded"
                role="group"
                aria-label="Ageing"
              >
                {o.buckets.map((b, i) =>
                  b.amountPaise ? (
                    <button
                      key={b.key}
                      type="button"
                      title={`${b.label}: ${formatPaise(b.amountPaise)}`}
                      aria-label={`${b.label}: ${formatPaise(b.amountPaise)}`}
                      aria-pressed={bucket === b.key}
                      onClick={() => setBucket(bucket === b.key ? null : b.key)}
                      className={cn("h-full", bucket && bucket !== b.key && "opacity-40")}
                      style={{
                        width: `${(b.amountPaise / totalBuckets) * 100}%`,
                        background: BUCKET_TONES[i],
                      }}
                    />
                  ) : null,
                )}
              </div>
              <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {o.buckets.map((b, i) => (
                  <li key={b.key} className="flex items-center gap-1.5">
                    <span
                      className="inline-block size-2.5 rounded-sm"
                      style={{ background: BUCKET_TONES[i] }}
                    />
                    {b.label} {formatPaise(b.amountPaise)}
                  </li>
                ))}
              </ul>
              {o.unknownDatePaise > 0 && (
                <p className="text-xs text-muted-foreground">
                  {formatPaise(o.unknownDatePaise)} is from opening balances with no date, counted
                  from the import day.
                </p>
              )}
            </div>
          )}
        </Card>
      )}

      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Show">
        {CREDIT_FILTERS.map((f) => (
          <Button
            key={f.value}
            size="sm"
            role="radio"
            aria-checked={filter === f.value}
            variant={filter === f.value ? "default" : "outline"}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </Button>
        ))}
      </div>
      <Card>
        {!list.data ? (
          <div className="p-4">
            <Spinner />
          </div>
        ) : list.data.items.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">Nobody to show here.</p>
        ) : (
          <ul aria-label="To clear">
            {list.data.items.map((r) => (
              <Row
                key={r.customerId}
                r={r}
                onSettle={() => setSettle(r)}
                onFollowup={() => setFollowup(r)}
                onHistory={() => setHistory(r)}
              />
            ))}
          </ul>
        )}
      </Card>

      {!!writeoffs.data?.items.length && (
        <Card className="grid gap-2 p-4">
          <h3 className="font-semibold">Write-off candidates</h3>
          <p className="text-xs text-muted-foreground">
            {writeoffs.data.rule}. Nothing is written off automatically: open the customer to
            decide.
          </p>
          <ul className="grid gap-1 text-sm">
            {writeoffs.data.items.map((r) => (
              <li key={r.customerId} className="flex justify-between gap-2">
                <Link href={`/customers/view/?id=${r.customerId}`} className="underline">
                  {r.name}
                </Link>
                <span className="tabular-nums">{formatPaise(r.olderThan180Paise)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {settle && (
        <SettleDialog
          customer={{
            id: settle.customerId,
            name: settle.name,
            phone: settle.phone,
            duePaise: settle.ageing.duePaise,
          }}
          onClose={() => setSettle(null)}
        />
      )}
      {followup && <FollowupDialog row={followup} onClose={() => setFollowup(null)} />}
      {history && <HistoryDialog row={history} onClose={() => setHistory(null)} />}
    </section>
  );
}
