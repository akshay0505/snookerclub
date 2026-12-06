"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { api } from "@/lib/api";
import { itemsLabel } from "@/lib/utils";
import { errorCode, errorText } from "@/lib/errors";
import { useIdempotencyKey } from "@/lib/idempotency";
import { keys, useBoard, useOpenTabs, useCreditInfo } from "@/lib/queries";
import type { Bill, CounterTab } from "@/lib/types";
import { CustomerPicker, type CustomerChoice } from "../customer-picker";
import { formatPaise, Money } from "../money";
import { PaymentEntry, type PaymentState } from "../payment-entry";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Field } from "../ui/label";
import { toast } from "../ui/toaster";

/** Starts an empty tab for a customer (or with the given cart items). */
export function NewTabDialog({
  items = [],
  initialName = "",
  initialCustomer,
  onClose,
  onCreated,
}: {
  items?: { productId: string; quantity: number }[];
  initialName?: string;
  /** A customer already picked (e.g. on the counter), carried into the new tab. */
  initialCustomer?: CustomerChoice;
  onClose: () => void;
  onCreated?: (tab: CounterTab) => void;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const [customer, setCustomer] = useState<CustomerChoice>(
    initialCustomer ?? { customerId: null, walkInName: initialName, label: initialName },
  );
  const name = customer.customerId ? customer.label : customer.walkInName.trim();
  const create = useMutation({
    mutationFn: () =>
      api<{ tab: CounterTab }>("/counter-tabs", {
        method: "POST",
        body: {
          customerId: customer.customerId,
          customerName: customer.customerId ? null : name,
          items,
        },
      }),
    onSuccess: ({ tab }) => {
      qc.invalidateQueries({ queryKey: keys.tabs });
      toast.success(`Tab opened for ${tab.customerName}`);
      onClose();
      if (onCreated) onCreated(tab);
      else router.push(`/counter-sale/tab/?id=${tab.id}`);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Open a tab"
        description="Keep items on a customer's tab and take payment later."
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Customer" htmlFor="customer">
            <CustomerPicker value={customer} onChange={setCustomer} />
          </Field>
          {create.error && <p className="text-sm text-destructive">{errorText(create.error)}</p>}
          <Button type="submit" loading={create.isPending} disabled={!name}>
            Open tab
            {items.length ? ` with ${itemsLabel(items.reduce((n, i) => n + i.quantity, 0))}` : ""}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function PayTabDialog({ tab, onClose }: { tab: CounterTab; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [pay, setPay] = useState<PaymentState>({ payments: [], remainingPaise: 0, valid: false });
  // Credit needs a saved customer: a tab opened with just a name can be linked to one here.
  const [customer, setCustomer] = useState<CustomerChoice>(
    tab.customerId
      ? { customerId: tab.customerId, walkInName: "", label: tab.customerName }
      : { customerId: null, walkInName: tab.customerName, label: "" },
  );
  const credit = useCreditInfo(customer.customerId);
  const onPay = useCallback((s: PaymentState) => setPay(s), []);
  const body = {
    version: tab.version,
    payments: pay.payments,
    ...(customer.customerId ? { customerId: customer.customerId } : {}),
  };
  const idem = useIdempotencyKey(body);
  const close = useMutation({
    mutationFn: () =>
      api<{ bill: Bill }>(`/counter-tabs/${tab.id}/close`, {
        method: "POST",
        body,
        idempotencyKey: idem.key,
      }),
    onSuccess: ({ bill }) => {
      qc.invalidateQueries({ queryKey: keys.tabs });
      qc.invalidateQueries({ queryKey: ["bills"] });
      toast.success(`Bill ${bill.billNumber} saved`);
      onClose();
      router.push(`/bills/view/?id=${bill.id}`);
    },
    onError: (err) => {
      if (errorCode(err) === "VERSION_MISMATCH")
        qc.invalidateQueries({ queryKey: keys.tab(tab.id) });
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && !close.isPending && onClose()}>
      <DialogContent title={`Pay ${tab.customerName}'s tab`}>
        <div className="grid gap-4">
          <div className="flex items-baseline justify-between">
            <span className="text-lg font-semibold">Total</span>
            <Money paise={tab.totalPaise} className="text-2xl font-bold" />
          </div>
          <Field label="Customer (needed for credit)" htmlFor="customer">
            <CustomerPicker value={customer} onChange={setCustomer} />
          </Field>
          {!customer.customerId && (
            <p className="-mt-2 text-xs text-muted-foreground">
              To put this on credit, pick the customer or save them as a new customer.
            </p>
          )}
          <PaymentEntry
            key={`${tab.totalPaise}-${customer.customerId ?? ""}`}
            totalPaise={tab.totalPaise}
            onChange={onPay}
            credit={credit}
          />
          {close.error && (
            <p className="text-sm text-destructive" role="alert">
              {errorText(close.error)}
            </p>
          )}
          <Button
            size="lg"
            loading={close.isPending}
            disabled={!pay.valid || close.isPending}
            onClick={() => close.mutate()}
          >
            Confirm payment · <Money paise={tab.totalPaise} />
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Picks a running table for a tab's items. */
export function MoveTabToTableDialog({ tab, onClose }: { tab: CounterTab; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const board = useBoard();
  const live = board.data?.tables.filter((t) => t.session) ?? [];
  const [sessionId, setSessionId] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: () =>
      api<{ sessionId: string }>(`/counter-tabs/${tab.id}/transfer`, {
        method: "POST",
        body: { sessionId, version: tab.version },
      }),
    onSuccess: ({ sessionId: sid }) => {
      qc.invalidateQueries({ queryKey: keys.tabs });
      qc.invalidateQueries({ queryKey: keys.board });
      qc.invalidateQueries({ queryKey: keys.session(sid) });
      toast.success("Items moved to the table bill");
      onClose();
      router.push(`/sessions/view/?id=${sid}`);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Move to a table bill"
        description={`${itemsLabel(tab.itemCount)} worth ${formatPaise(tab.totalPaise)} join the table's bill. Start the table first if it is not running.`}
      >
        <div className="grid gap-2">
          {!live.length && (
            <p className="text-sm text-muted-foreground">No table is running right now.</p>
          )}
          {live.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSessionId(t.session!.id)}
              className={`flex min-h-12 items-center justify-between rounded-md border px-3 text-left ${sessionId === t.session!.id ? "border-primary bg-accent" : "hover:bg-muted"}`}
            >
              <span className="font-semibold">{t.name}</span>
              <span className="text-sm text-muted-foreground">{t.session!.customerName}</span>
            </button>
          ))}
          {move.error && <p className="text-sm text-destructive">{errorText(move.error)}</p>}
          <Button
            className="mt-2"
            disabled={!sessionId}
            loading={move.isPending}
            onClick={() => move.mutate()}
          >
            Move items
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** From a session: bring in a customer's open tab. */
export function AddTabToSessionDialog({
  sessionId,
  onClose,
}: {
  sessionId: string;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const tabs = useOpenTabs();
  const withItems = tabs.data?.filter((t) => t.itemCount > 0) ?? [];
  const [tabId, setTabId] = useState<string | null>(null);
  const tab = withItems.find((t) => t.id === tabId);
  const move = useMutation({
    mutationFn: () =>
      api(`/counter-tabs/${tabId}/transfer`, {
        method: "POST",
        body: { sessionId, version: tab?.version },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.tabs });
      qc.invalidateQueries({ queryKey: keys.board });
      qc.invalidateQueries({ queryKey: keys.session(sessionId) });
      toast.success("Tab added to this table");
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title="Add an open counter tab"
        description="Its items join this table's bill at the prices they were sold at."
      >
        <div className="grid gap-2">
          {!withItems.length && (
            <p className="text-sm text-muted-foreground">No open tabs with items.</p>
          )}
          {withItems.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTabId(t.id)}
              className={`flex min-h-12 items-center justify-between rounded-md border px-3 text-left ${tabId === t.id ? "border-primary bg-accent" : "hover:bg-muted"}`}
            >
              <span>
                <span className="font-semibold">{t.customerName}</span>
                <span className="text-sm text-muted-foreground"> · {itemsLabel(t.itemCount)}</span>
              </span>
              <Money paise={t.totalPaise} className="font-semibold" />
            </button>
          ))}
          {move.error && <p className="text-sm text-destructive">{errorText(move.error)}</p>}
          <Button
            className="mt-2"
            disabled={!tabId}
            loading={move.isPending}
            onClick={() => move.mutate()}
          >
            Add to this table
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
