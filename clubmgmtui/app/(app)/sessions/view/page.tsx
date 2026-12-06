"use client";

import { computeBill } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ArrowRightLeft,
  Ban,
  Clock,
  Pause,
  Play,
  Receipt,
  ShoppingBasket,
  Trash2,
  UserPen,
} from "lucide-react";
import { Suspense, useState } from "react";
import { Money } from "@/components/money";
import { ProductPicker } from "@/components/product-picker";
import { AddTabToSessionDialog } from "@/components/tabs/tab-dialogs";
import { CloseDialog } from "@/components/session/close-dialog";
import {
  CustomerDialog,
  MoveDialog,
  StartTimeDialog,
  VoidDialog,
} from "@/components/session/session-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { keys, useProducts, useSession } from "@/lib/queries";
import { formatDuration, playedSeconds, useServerNow } from "@/lib/server-time";
import type { Product, SessionDetail } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

type Result = { serverNow: string; session: SessionDetail };
type DialogName = "close" | "move" | "start" | "void" | "tab" | "customer" | null;

const STATUS: Record<
  SessionDetail["status"],
  { label: string; variant: "default" | "warning" | "muted" | "destructive" }
> = {
  open: { label: "Playing", variant: "default" },
  paused: { label: "Paused", variant: "warning" },
  reopened: { label: "Reopened", variant: "warning" },
  closed: { label: "Closed", variant: "muted" },
  void: { label: "Void", variant: "destructive" },
};

function SessionScreen({ id }: { id: string }) {
  const { data, isPending, error } = useSession(id);
  const { data: products } = useProducts();
  const { data: me } = useMe();
  const qc = useQueryClient();
  const router = useRouter();
  const now = useServerNow(data?.serverNow);
  const [dialog, setDialog] = useState<DialogName>(null);

  const apply = (r: Result) => {
    qc.setQueryData(keys.session(id), r);
    qc.invalidateQueries({ queryKey: keys.board });
  };
  const onFail = (err: unknown) => {
    toast.error(errorText(err));
    qc.invalidateQueries({ queryKey: keys.session(id) });
  };
  const toggle = useMutation({
    mutationFn: (action: "pause" | "resume") =>
      api<Result>(`/sessions/${id}/${action}`, {
        method: "POST",
        body: { version: data?.session.version },
      }),
    onSuccess: apply,
    onError: onFail,
  });
  const addItem = useMutation({
    mutationFn: (p: Product) =>
      api<Result>(`/sessions/${id}/items`, {
        method: "POST",
        body: { productId: p.id, quantity: 1 },
      }),
    onSuccess: (r, p) => {
      apply(r);
      toast.success(`Added ${p.name}`, { duration: 1200 });
    },
    onError: onFail,
  });
  const removeItem = useMutation({
    mutationFn: (itemId: string) =>
      api<Result>(`/sessions/${id}/items/${itemId}`, { method: "DELETE" }),
    onSuccess: apply,
    onError: onFail,
  });

  if (isPending) return <PageSpinner />;
  if (error || !data) return <p className="text-destructive">{errorText(error)}</p>;

  const s = data.session;
  const editable = s.status === "open" || s.status === "paused" || s.status === "reopened";
  const seconds = playedSeconds(s.segments, now);
  let tableCharge = s.estimate?.tableChargePaise ?? 0;
  if (s.status === "open") {
    try {
      tableCharge = computeBill({
        now: new Date(now),
        segments: s.segments,
        rounding: s.rounding,
        items: [],
      }).tableChargePaise;
    } catch {
      /* keep the server figure */
    }
  }
  // Discounts need the rule definitions, which only the server has: use its figure (refreshed by polling).
  const discount = s.estimate?.discountPaise ?? 0;
  const discountLabel =
    s.estimate?.lines.find((l) => l.lineType === "discount")?.description ?? "Offer";
  const itemsTotal = s.estimate?.itemsTotalPaise ?? s.items.reduce((n, i) => n + i.amountPaise, 0);
  const counts = s.items.reduce<Record<string, number>>(
    (acc, i) => ({ ...acc, [i.productId]: (acc[i.productId] ?? 0) + i.quantity }),
    {},
  );
  const busy = toggle.isPending || addItem.isPending || removeItem.isPending;

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
      <div className="grid content-start gap-5">
        <div className="flex items-center gap-2">
          <Link
            href="/"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            aria-label="Back to tables"
          >
            <ArrowLeft />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-bold">
              {s.tableName} · {s.customerName}
            </h1>
            <p className="text-sm text-muted-foreground">Started {formatDateTime(s.startedAt)}</p>
          </div>
          <Badge variant={STATUS[s.status].variant}>{STATUS[s.status].label}</Badge>
          {editable && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Change customer"
              title="Change who pays"
              onClick={() => setDialog("customer")}
            >
              <UserPen />
            </Button>
          )}
        </div>

        <Card className="grid gap-4 p-5">
          <p
            className="text-center font-mono text-5xl font-bold tabular-nums sm:text-6xl"
            aria-label="Time played"
          >
            {formatDuration(seconds)}
          </p>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div>
              <dt className="text-xs text-muted-foreground">Table</dt>
              <dd className="text-lg font-semibold">
                <Money paise={tableCharge} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Items</dt>
              <dd className="text-lg font-semibold">
                <Money paise={itemsTotal} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Total</dt>
              <dd className="text-lg font-bold text-primary">
                <Money paise={tableCharge + discount + itemsTotal} />
              </dd>
            </div>
          </dl>
          {discount < 0 && (
            <p className="-mt-2 text-center text-sm font-medium text-primary">
              {discountLabel}: <Money paise={discount} />
            </p>
          )}
          {s.segments.length > 1 && (
            <ul className="grid gap-1 border-t pt-3 text-xs text-muted-foreground">
              {s.segments.map((seg) => (
                <li key={seg.id} className="flex justify-between">
                  <span>
                    {seg.tableName} · <Money paise={seg.ratePerHourPaise} />
                    /h
                  </span>
                  <span className="tabular-nums">{formatDuration(playedSeconds([seg], now))}</span>
                </li>
              ))}
            </ul>
          )}
          {editable ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {s.status === "open" && (
                <Button variant="outline" disabled={busy} onClick={() => toggle.mutate("pause")}>
                  <Pause /> Pause
                </Button>
              )}
              {s.status === "paused" && (
                <Button variant="outline" disabled={busy} onClick={() => toggle.mutate("resume")}>
                  <Play /> Resume
                </Button>
              )}
              {s.status !== "reopened" && (
                <Button variant="outline" onClick={() => setDialog("move")}>
                  <ArrowRightLeft /> Move
                </Button>
              )}
              <Button variant="outline" onClick={() => setDialog("start")}>
                <Clock /> Start time
              </Button>
              <Button className="col-span-2 sm:col-span-1" onClick={() => setDialog("close")}>
                <Receipt /> Close &amp; pay
              </Button>
            </div>
          ) : (
            <p className="text-center text-sm text-muted-foreground">
              {s.status === "void"
                ? `Voided: ${s.voidReason}`
                : "This session is closed. Open Today's bills to see the bill."}
            </p>
          )}
        </Card>

        {editable && products && (
          <section aria-label="Add items">
            <h2 className="mb-3 font-semibold">Add items</h2>
            <ProductPicker
              products={products}
              onPick={(p) => addItem.mutate(p)}
              disabled={addItem.isPending}
              counts={counts}
            />
          </section>
        )}
      </div>

      <aside className="grid content-start gap-3">
        <h2 className="font-semibold">Items on this table</h2>
        {!s.items.length ? (
          <EmptyState icon={Receipt} title="No items yet" text="Tap a product to add it." />
        ) : (
          <ul className="grid gap-2">
            {s.items.map((i) => (
              <li key={i.id}>
                <Card className="flex items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {i.quantity > 1 ? `${i.quantity} × ` : ""}
                      {i.productName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <Money paise={i.amountPaise} /> · {i.addedByName}
                      {i.fromCounterTab && " · from counter tab"}
                    </p>
                  </div>
                  {editable && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${i.productName}`}
                      disabled={busy}
                      onClick={() => {
                        if (confirm(`Remove ${i.productName}?`)) removeItem.mutate(i.id);
                      }}
                    >
                      <Trash2 className="text-destructive" />
                    </Button>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
        {editable && (
          <Button variant="outline" className="justify-self-start" onClick={() => setDialog("tab")}>
            <ShoppingBasket /> Add a counter tab
          </Button>
        )}
        {editable && me?.role === "admin" && (
          <Button
            variant="ghost"
            className="justify-self-start text-destructive"
            onClick={() => setDialog("void")}
          >
            <Ban /> Void session
          </Button>
        )}
      </aside>

      {dialog === "close" && <CloseDialog sessionId={s.id} onClose={() => setDialog(null)} />}
      {dialog === "tab" && (
        <AddTabToSessionDialog sessionId={s.id} onClose={() => setDialog(null)} />
      )}
      {dialog === "customer" && <CustomerDialog session={s} onClose={() => setDialog(null)} />}
      {dialog === "move" && <MoveDialog session={s} onClose={() => setDialog(null)} />}
      {dialog === "start" && <StartTimeDialog session={s} onClose={() => setDialog(null)} />}
      {dialog === "void" && (
        <VoidDialog session={s} onClose={() => setDialog(null)} onVoided={() => router.push("/")} />
      )}
    </div>
  );
}

function SessionFromQuery() {
  const id = useSearchParams().get("id");
  if (!id) return <p className="text-muted-foreground">No session selected.</p>;
  return <SessionScreen id={id} />;
}

export default function SessionPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <SessionFromQuery />
    </Suspense>
  );
}
