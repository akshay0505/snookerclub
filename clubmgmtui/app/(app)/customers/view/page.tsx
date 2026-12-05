"use client";

import { formatPaise } from "@snooker/billing-engine";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Ban,
  CircleMinus,
  Gauge,
  HandCoins,
  Pencil,
  SlidersHorizontal,
  UserCheck,
} from "lucide-react";
import { Suspense, useState } from "react";
import {
  CorrectionDialog,
  CreditLimitDialog,
  SettleDialog,
} from "@/components/customers/credit-dialogs";
import { MembershipPanel } from "@/components/customers/membership-panel";
import { Money } from "@/components/money";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { useMe, useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { keys, useCustomer } from "@/lib/queries";
import type { CreditEntry, Customer } from "@/lib/types";
import { cn, formatDateTime } from "@/lib/utils";

const ENTRY: Record<CreditEntry["entryType"], string> = {
  opening: "Opening balance",
  charge: "Bill on credit",
  payment: "Payment received",
  adjustment: "Adjustment",
  writeoff: "Written off",
  reversal: "Bill reopened",
};

type LedgerPage = { duePaise: number; items: CreditEntry[]; nextCursor: string | null };

function EditDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone ?? "");
  const [notes, setNotes] = useState(customer.notes ?? "");
  const save = useMutation({
    mutationFn: () =>
      api(`/customers/${customer.id}`, {
        method: "PATCH",
        body: { name: name.trim(), phone: phone.trim() || null, notes: notes.trim() || null },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.customer(customer.id) });
      qc.invalidateQueries({ queryKey: ["customers"] });
      toast.success("Saved");
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={`Edit ${customer.name}`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Field label="Name" htmlFor="cu-name">
            <Input
              id="cu-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              required
            />
          </Field>
          <Field label="Phone" htmlFor="cu-phone">
            <Input
              id="cu-phone"
              inputMode="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={20}
            />
          </Field>
          <Field label="Notes" htmlFor="cu-notes">
            <Input
              id="cu-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
            />
          </Field>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button type="submit" loading={save.isPending} disabled={!name.trim()}>
            Save
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CustomerScreen({ id }: { id: string }) {
  const { data: me } = useMe();
  const { data: settings } = useSettings();
  const qc = useQueryClient();
  const { data: c, isPending, error } = useCustomer(id);
  const ledger = useInfiniteQuery({
    queryKey: ["customer-ledger", id],
    queryFn: ({ pageParam }) =>
      api<LedgerPage>(`/customers/${id}/ledger?limit=30${pageParam ? `&cursor=${pageParam}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const [dialog, setDialog] = useState<"settle" | "limit" | "adjust" | "writeoff" | "edit" | null>(
    null,
  );
  const toggleActive = useMutation({
    mutationFn: () =>
      api(`/customers/${id}`, { method: "PATCH", body: { isActive: !c?.isActive } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.customer(id) });
      qc.invalidateQueries({ queryKey: ["customers"] });
    },
    onError: (e) => toast.error(errorText(e)),
  });

  if (isPending) return <PageSpinner />;
  if (error || !c) return <p className="text-destructive">{errorText(error)}</p>;
  const due = c.duePaise ?? 0;
  const admin = me?.role === "admin";
  const entries = ledger.data?.pages.flatMap((p) => p.items) ?? [];
  const room = c.creditLimitPaise == null ? null : Math.max(0, c.creditLimitPaise - due);

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-4">
      <div className="flex items-center gap-2">
        <Link
          href="/customers/"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label="Back to customers"
        >
          <ArrowLeft />
        </Link>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-bold">{c.name}</h1>
          <p className="text-sm text-muted-foreground">
            {c.phone ?? "No phone"}
            {c.notes ? ` · ${c.notes}` : ""}
          </p>
        </div>
        {c.isActive === false && <Badge variant="muted">inactive</Badge>}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Edit customer"
          onClick={() => setDialog("edit")}
        >
          <Pencil />
        </Button>
      </div>

      <Card className="grid gap-4 p-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-sm text-muted-foreground">Amount due</p>
            <Money paise={due} className={cn("text-4xl font-bold", due > 0 && "text-warning")} />
          </div>
          <p className="text-right text-sm text-muted-foreground">
            Limit {c.creditLimitPaise == null ? "none" : formatPaise(c.creditLimitPaise)}
            {room !== null && <span className="block">can take {formatPaise(room)} more</span>}
          </p>
        </div>
        <Button size="lg" disabled={due <= 0} onClick={() => setDialog("settle")}>
          <HandCoins /> Settle
        </Button>
        {admin && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Button variant="outline" size="sm" onClick={() => setDialog("limit")}>
              <Gauge /> Limit
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDialog("adjust")}>
              <SlidersHorizontal /> Adjust
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={due <= 0}
              onClick={() => setDialog("writeoff")}
            >
              <CircleMinus /> Write off
            </Button>
            <Button
              variant="outline"
              size="sm"
              loading={toggleActive.isPending}
              onClick={() => toggleActive.mutate()}
            >
              {c.isActive === false ? <UserCheck /> : <Ban />}{" "}
              {c.isActive === false ? "Activate" : "Deactivate"}
            </Button>
          </div>
        )}
      </Card>

      <MembershipPanel customer={c} admin={admin} />

      <section aria-label="Credit history" className="grid gap-2">
        <h2 className="font-semibold">Credit history</h2>
        {ledger.isPending ? (
          <PageSpinner />
        ) : !entries.length ? (
          <p className="text-sm text-muted-foreground">No credit history yet.</p>
        ) : (
          <ul className="grid gap-2">
            {entries.map((e) => (
              <li key={e.id}>
                <Card className="flex items-center justify-between gap-3 p-3">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {ENTRY[e.entryType]}
                      {e.method ? ` · ${e.method.toUpperCase()}` : ""}
                      {e.billNumber ? (
                        <Link
                          href={`/bills/view/?id=${e.billId}`}
                          className="ml-1 text-primary underline-offset-4 hover:underline"
                        >
                          {e.billNumber}
                        </Link>
                      ) : null}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatDateTime(e.createdAt, settings?.timezone)} ·{" "}
                      {e.createdByName ?? "System"}
                      {e.reason ? ` · ${e.reason}` : ""}
                      {e.reference ? ` · ref ${e.reference}` : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    <p
                      className={cn(
                        "font-bold",
                        e.deltaPaise > 0 ? "text-warning" : "text-primary",
                      )}
                    >
                      {e.deltaPaise > 0 ? "+" : "−"}
                      {formatPaise(e.amountPaise)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      due {formatPaise(e.balanceAfterPaise)}
                    </p>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        )}
        {ledger.hasNextPage && (
          <Button
            variant="outline"
            className="justify-self-center"
            loading={ledger.isFetchingNextPage}
            onClick={() => ledger.fetchNextPage()}
          >
            Load older
          </Button>
        )}
      </section>

      {dialog === "settle" && <SettleDialog customer={c} onClose={() => setDialog(null)} />}
      {dialog === "limit" && <CreditLimitDialog customer={c} onClose={() => setDialog(null)} />}
      {(dialog === "adjust" || dialog === "writeoff") && (
        <CorrectionDialog customer={c} kind={dialog} onClose={() => setDialog(null)} />
      )}
      {dialog === "edit" && <EditDialog customer={c} onClose={() => setDialog(null)} />}
    </div>
  );
}

function FromQuery() {
  const id = useSearchParams().get("id");
  return id ? (
    <CustomerScreen id={id} />
  ) : (
    <p className="text-muted-foreground">No customer selected.</p>
  );
}

export default function CustomerPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <FromQuery />
    </Suspense>
  );
}
