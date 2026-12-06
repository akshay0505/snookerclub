"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRightLeft, Ban, Loader2, Receipt, Trash2, Wallet } from "lucide-react";
import { Suspense, useState } from "react";
import { Money } from "@/components/money";
import { ProductPicker } from "@/components/product-picker";
import { MoveTabToTableDialog, PayTabDialog } from "@/components/tabs/tab-dialogs";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { useMe, useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { keys, useProducts, useTab } from "@/lib/queries";
import type { CounterTab, Product } from "@/lib/types";
import { formatDateTime, itemsLabel } from "@/lib/utils";
import { clockText } from "@/lib/zoned";

const STATUS: Record<CounterTab["status"], string> = {
  open: "Open",
  paid: "Paid",
  transferred: "Moved to a table",
  void: "Cancelled",
};

function TabScreen({ id }: { id: string }) {
  const { data: tab, isPending, error } = useTab(id);
  const { data: products } = useProducts();
  const { data: me } = useMe();
  const tz = useSettings().data?.timezone ?? "Asia/Kolkata";
  const qc = useQueryClient();
  const router = useRouter();
  const [dialog, setDialog] = useState<"pay" | "move" | null>(null);

  const apply = (r: { tab: CounterTab }) => {
    qc.setQueryData(keys.tab(id), r.tab);
    qc.invalidateQueries({ queryKey: keys.tabs });
  };
  const onFail = (err: unknown) => {
    toast.error(errorText(err));
    qc.invalidateQueries({ queryKey: keys.tab(id) });
  };
  const add = useMutation({
    mutationFn: (p: Product) =>
      api<{ tab: CounterTab }>(`/counter-tabs/${id}/items`, {
        method: "POST",
        body: { productId: p.id, quantity: 1 },
      }),
    onSuccess: (r, p) => {
      apply(r);
      toast.success(`Added ${p.name}`, { duration: 1200 });
    },
    onError: onFail,
  });
  // No confirm: a wrong tap is fixed with Undo, which adds the same product and quantity back.
  const remove = useMutation({
    mutationFn: (item: CounterTab["items"][number]) =>
      api<{ tab: CounterTab }>(`/counter-tabs/${id}/items/${item.id}`, { method: "DELETE" }),
    onSuccess: (r, item) => {
      apply(r);
      toast(`Removed ${item.quantity > 1 ? `${item.quantity} × ` : ""}${item.productName}`, {
        action: {
          label: "Undo",
          onClick: () =>
            api<{ tab: CounterTab }>(`/counter-tabs/${id}/items`, {
              method: "POST",
              body: { productId: item.productId, quantity: item.quantity },
            }).then(apply, onFail),
        },
      });
    },
    onError: onFail,
  });
  const cancel = useMutation({
    mutationFn: (reason: string | null) =>
      api<{ tab: CounterTab }>(`/counter-tabs/${id}/cancel`, { method: "POST", body: { reason } }),
    onSuccess: (r) => {
      apply(r);
      toast.success("Tab cancelled");
      router.push("/counter-sale/");
    },
    onError: onFail,
  });

  if (isPending) return <PageSpinner />;
  if (error || !tab) return <p className="text-destructive">{errorText(error)}</p>;
  const open = tab.status === "open";
  const counts = tab.items.reduce<Record<string, number>>(
    (acc, i) => ({ ...acc, [i.productId]: (acc[i.productId] ?? 0) + i.quantity }),
    {},
  );

  const askCancel = () => {
    if (!tab.items.length) {
      if (confirm("Cancel this empty tab?")) cancel.mutate(null);
      return;
    }
    const reason = prompt("Reason for cancelling a tab with items:");
    if (reason && reason.trim().length >= 3) cancel.mutate(reason.trim());
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_22rem]">
      <div className="grid content-start gap-5">
        <div className="flex items-center gap-2">
          <Link
            href="/counter-sale/"
            className={buttonVariants({ variant: "ghost", size: "icon" })}
            aria-label="Back to counter"
          >
            <ArrowLeft />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-2xl font-bold">{tab.customerName}&apos;s tab</h1>
            <p className="text-sm text-muted-foreground">
              Opened {formatDateTime(tab.createdAt)}
              {tab.createdByName ? ` by ${tab.createdByName}` : ""}
            </p>
          </div>
          <Badge variant={open ? "warning" : "muted"}>{STATUS[tab.status]}</Badge>
        </div>

        <Card className="grid gap-4 p-5">
          <div className="flex items-baseline justify-between">
            <span className="text-muted-foreground">{itemsLabel(tab.itemCount)}</span>
            <Money paise={tab.totalPaise} className="text-3xl font-bold" />
          </div>
          {open ? (
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                disabled={!tab.items.length}
                onClick={() => setDialog("move")}
              >
                <ArrowRightLeft /> Move to table
              </Button>
              <Button disabled={!tab.items.length} onClick={() => setDialog("pay")}>
                <Wallet /> Pay now
              </Button>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {tab.status === "paid" && tab.billId && (
                <Link className="font-semibold text-primary" href={`/bills/view/?id=${tab.billId}`}>
                  View the bill
                </Link>
              )}
              {tab.status === "transferred" && tab.transferredSessionId && (
                <Link
                  className="font-semibold text-primary"
                  href={`/sessions/view/?id=${tab.transferredSessionId}`}
                >
                  Open the table session
                </Link>
              )}
              {tab.status === "void" && `Cancelled${tab.voidReason ? `: ${tab.voidReason}` : ""}`}
            </p>
          )}
        </Card>

        {open && products && (
          <section aria-label="Add items">
            <h2 className="mb-3 font-semibold">Add items</h2>
            <ProductPicker
              products={products}
              onPick={(p) => add.mutate(p)}
              disabled={add.isPending}
              counts={counts}
              adding={add.isPending ? add.variables : null}
            />
          </section>
        )}
      </div>

      <aside className="grid content-start gap-3">
        <h2 className="font-semibold">Items on this tab</h2>
        {!tab.items.length && !add.isPending ? (
          <EmptyState
            icon={Receipt}
            title="No items yet"
            text="Tap or search a product to add it."
          />
        ) : (
          <ul className="grid gap-2">
            {add.isPending && add.variables && (
              <li>
                <Card className="flex items-center gap-2 border-dashed p-3 text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
                  <span className="truncate">Adding {add.variables.name}…</span>
                </Card>
              </li>
            )}
            {tab.items.map((i) => (
              <li key={i.id}>
                <Card className="flex items-center justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {i.quantity > 1 ? `${i.quantity} × ` : ""}
                      {i.productName}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <Money paise={i.amountPaise} /> · {clockText(i.addedAt, tz)} · {i.addedByName}
                    </p>
                  </div>
                  {open && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${i.productName}`}
                      disabled={remove.isPending}
                      onClick={() => remove.mutate(i)}
                    >
                      {remove.isPending && remove.variables?.id === i.id ? (
                        <Loader2 className="animate-spin text-destructive" aria-hidden />
                      ) : (
                        <Trash2 className="text-destructive" />
                      )}
                    </Button>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
        {open && (tab.items.length === 0 || me?.role === "admin") && (
          <Button
            variant="ghost"
            className="justify-self-start text-destructive"
            onClick={askCancel}
            loading={cancel.isPending}
          >
            <Ban /> Cancel tab
          </Button>
        )}
      </aside>

      {dialog === "pay" && <PayTabDialog tab={tab} onClose={() => setDialog(null)} />}
      {dialog === "move" && <MoveTabToTableDialog tab={tab} onClose={() => setDialog(null)} />}
    </div>
  );
}

function FromQuery() {
  const id = useSearchParams().get("id");
  return id ? <TabScreen id={id} /> : <p className="text-muted-foreground">No tab selected.</p>;
}

export default function TabPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <FromQuery />
    </Suspense>
  );
}
