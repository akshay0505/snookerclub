"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { Minus, NotebookPen, Plus, ShoppingBasket } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Money } from "@/components/money";
import { CustomerPicker, type CustomerChoice } from "@/components/customer-picker";
import { PaymentEntry, type PaymentState } from "@/components/payment-entry";
import { ProductPicker } from "@/components/product-picker";
import { NewTabDialog } from "@/components/tabs/tab-dialogs";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/label";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { itemsLabel } from "@/lib/utils";
import { errorText } from "@/lib/errors";
import { useIdempotencyKey } from "@/lib/idempotency";
import { useCreditInfo, useOpenTabs, useProducts } from "@/lib/queries";
import type { Bill, Product } from "@/lib/types";

type Cart = Record<string, number>;

export default function CounterSalePage() {
  const { data: products, isPending } = useProducts();
  const qc = useQueryClient();
  const [cart, setCart] = useState<Cart>({});
  const emptyCustomer: CustomerChoice = { customerId: null, walkInName: "", label: "" };
  const [customer, setCustomer] = useState<CustomerChoice>(emptyCustomer);
  const credit = useCreditInfo(customer.customerId);
  const [pay, setPay] = useState<PaymentState>({ payments: [], remainingPaise: 0, valid: false });
  const [resetKey, setResetKey] = useState(0);
  const [lastBill, setLastBill] = useState<Bill | null>(null);
  const [newTab, setNewTab] = useState<"empty" | "cart" | null>(null);
  const { data: tabs } = useOpenTabs();
  const onPay = useCallback((s: PaymentState) => setPay(s), []);

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const lines = Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, quantity]) => ({ product: byId.get(id), quantity }))
    .filter((l): l is { product: Product; quantity: number } => !!l.product);
  // Display only. The server reads prices itself.
  const total = lines.reduce((s, l) => s + l.quantity * l.product.sellingPricePaise, 0);

  const change = (id: string, delta: number) =>
    setCart((c) => ({ ...c, [id]: Math.max(0, Math.min(99, (c[id] ?? 0) + delta)) }));

  const body = {
    items: lines.map((l) => ({ productId: l.product.id, quantity: l.quantity })),
    payments: pay.payments,
    customerId: customer.customerId,
    customerName: customer.customerId ? null : customer.walkInName.trim() || null,
  };
  const idem = useIdempotencyKey(body);

  const sell = useMutation({
    mutationFn: () =>
      api<{ bill: Bill }>("/counter-sales", { method: "POST", body, idempotencyKey: idem.key }),
    onSuccess: ({ bill }) => {
      idem.reset();
      toast.success(`Bill ${bill.billNumber} saved`);
      setLastBill(bill);
      setCart({});
      setCustomer(emptyCustomer);
      setResetKey((k) => k + 1);
      qc.invalidateQueries({ queryKey: ["bills"] });
    },
  });

  return (
    <>
      <PageHeader
        title="Counter sale"
        text="Items sold without a table. Pay now, or keep a tab open and pay later."
        action={
          <Button variant="outline" onClick={() => setNewTab("empty")}>
            <NotebookPen /> New tab
          </Button>
        }
      />
      {!!tabs?.length && (
        <section aria-label="Open tabs" className="mb-5">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Open tabs ({tabs.length})
          </h2>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {tabs.map((t) => (
              <li key={t.id}>
                <Link href={`/counter-sale/tab/?id=${t.id}`}>
                  <Card className="flex items-center justify-between gap-3 border-warning/50 p-3 hover:bg-muted/50">
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{t.customerName}</p>
                      <p className="text-xs text-muted-foreground">
                        {itemsLabel(t.itemCount)} · since{" "}
                        {new Intl.DateTimeFormat("en-IN", { timeStyle: "short" }).format(
                          new Date(t.createdAt),
                        )}
                      </p>
                    </div>
                    <Money paise={t.totalPaise} className="shrink-0 text-lg font-bold" />
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lastBill && (
        <Card className="mb-4 flex items-center justify-between gap-3 bg-accent p-3 text-sm">
          <span>
            Saved <span className="font-semibold">{lastBill.billNumber}</span> ·{" "}
            <Money paise={lastBill.totalPaise} />
          </span>
          <Link
            href={`/bills/view/?id=${lastBill.id}`}
            className="font-semibold text-primary underline-offset-4 hover:underline"
          >
            View bill
          </Link>
        </Card>
      )}
      <div className="grid gap-5 lg:grid-cols-[1fr_24rem]">
        <section aria-label="Products">
          {isPending ? (
            <PageSpinner />
          ) : (
            <ProductPicker
              products={products ?? []}
              onPick={(p) => change(p.id, 1)}
              counts={cart}
            />
          )}
        </section>

        <aside className="grid content-start gap-4">
          <Card className="grid gap-3 p-4">
            <h2 className="font-semibold">Cart</h2>
            {!lines.length ? (
              <EmptyState
                icon={ShoppingBasket}
                title="Cart is empty"
                text="Tap products to add them."
              />
            ) : (
              <ul className="grid gap-2">
                {lines.map(({ product, quantity }) => (
                  <li key={product.id} className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{product.name}</p>
                      <Money
                        paise={quantity * product.sellingPricePaise}
                        className="text-xs text-muted-foreground"
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-9"
                        aria-label={`One less ${product.name}`}
                        onClick={() => change(product.id, -1)}
                      >
                        <Minus />
                      </Button>
                      <span className="w-7 text-center font-semibold tabular-nums">{quantity}</span>
                      <Button
                        variant="outline"
                        size="icon"
                        className="size-9"
                        aria-label={`One more ${product.name}`}
                        onClick={() => change(product.id, 1)}
                      >
                        <Plus />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-baseline justify-between border-t pt-3">
              <span className="font-semibold">Total</span>
              <Money paise={total} className="text-xl font-bold" />
            </div>
          </Card>

          {!!lines.length && (
            <Card className="grid gap-4 p-4">
              <Field label="Customer (optional, needed for credit)" htmlFor="customer">
                <CustomerPicker key={resetKey} value={customer} onChange={setCustomer} />
              </Field>
              <PaymentEntry
                key={`${resetKey}-${total}-${customer.customerId ?? ""}`}
                totalPaise={total}
                onChange={onPay}
                credit={credit}
              />
              {sell.error && (
                <p className="text-sm text-destructive" role="alert">
                  {errorText(sell.error)}
                </p>
              )}
              <Button
                size="lg"
                loading={sell.isPending}
                disabled={!pay.valid || sell.isPending}
                onClick={() => sell.mutate()}
              >
                Confirm sale · <Money paise={total} />
              </Button>
              <Button variant="outline" onClick={() => setNewTab("cart")} disabled={sell.isPending}>
                <NotebookPen /> Keep open as a tab (pay later)
              </Button>
            </Card>
          )}
          {newTab && (
            <NewTabDialog
              items={newTab === "cart" ? body.items : []}
              initialCustomer={newTab === "cart" ? customer : undefined}
              onClose={() => setNewTab(null)}
              onCreated={
                newTab === "cart"
                  ? () => {
                      setCart({});
                      setCustomer(emptyCustomer);
                      setResetKey((k) => k + 1);
                    }
                  : undefined
              }
            />
          )}
        </aside>
      </div>
    </>
  );
}
