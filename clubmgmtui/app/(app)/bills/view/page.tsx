"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, RotateCcw } from "lucide-react";
import { Suspense, useState } from "react";
import { BillLines } from "@/components/bill-lines";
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
import { keys } from "@/lib/queries";
import type { Bill } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

function ReopenDialog({ bill, onClose }: { bill: Bill; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const [reason, setReason] = useState("");
  const reopen = useMutation({
    mutationFn: () =>
      api<{ bill: Bill; sessionId: string | null; closedDayWarning: string | null }>(
        `/bills/${bill.id}/reopen`,
        {
          method: "POST",
          body: { reason },
        },
      ),
    onSuccess: ({ sessionId, closedDayWarning }) => {
      if (closedDayWarning) toast.warning(closedDayWarning);
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      qc.invalidateQueries({ queryKey: ["bills"] });
      qc.invalidateQueries({ queryKey: keys.bill(bill.id) });
      qc.invalidateQueries({ queryKey: keys.reopened });
      qc.invalidateQueries({ queryKey: ["membership"] });
      onClose();
      if (sessionId) router.push(`/sessions/view/?id=${sessionId}`);
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Reopen ${bill.billNumber}`}
        description={
          bill.kind === "session"
            ? "The bill and its payments are reversed. The session returns for correction and must be closed again."
            : bill.kind === "recharge"
              ? "The membership is cancelled and its minutes removed. Refused once any of them has been played."
              : "The bill and its payments are reversed. Make a new counter sale if needed."
        }
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            reopen.mutate();
          }}
        >
          {bill.dayClosed && (
            <p
              className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning"
              role="alert"
            >
              {bill.businessDate} is already closed. Reopening this bill changes that day&apos;s
              cash; reopen and close the day again afterwards.
            </p>
          )}
          <Field label="Reason" htmlFor="reopen-reason">
            <Input
              id="reopen-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              minLength={3}
              maxLength={300}
              required
            />
          </Field>
          {reopen.error && <p className="text-sm text-destructive">{errorText(reopen.error)}</p>}
          <Button
            type="submit"
            variant="destructive"
            loading={reopen.isPending}
            disabled={reason.trim().length < 3}
          >
            Reopen bill
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function BillScreen({ id }: { id: string }) {
  const { data: me } = useMe();
  const { data: settings } = useSettings();
  const [reopening, setReopening] = useState(false);
  const { data, isPending, error } = useQuery({
    queryKey: keys.bill(id),
    queryFn: () => api<{ bill: Bill }>(`/bills/${id}`),
  });
  if (isPending) return <PageSpinner />;
  if (error || !data) return <p className="text-destructive">{errorText(error)}</p>;
  const b = data.bill;
  const tz = settings?.timezone;

  return (
    <div className="mx-auto grid w-full max-w-xl gap-4">
      <div className="flex items-center gap-2">
        <Link
          href="/bills/"
          className={buttonVariants({ variant: "ghost", size: "icon" })}
          aria-label="Back to bills"
        >
          <ArrowLeft />
        </Link>
        <h1 className="flex-1 text-2xl font-bold">{b.billNumber}</h1>
        {b.status === "reversed" ? (
          <Badge variant="destructive">Reopened</Badge>
        ) : (
          <Badge>Paid</Badge>
        )}
      </div>
      <Card className="grid gap-4 p-5">
        <div className="grid gap-1 text-sm text-muted-foreground">
          <p>
            <span className="font-medium text-foreground">{b.customerName ?? "Walk-in"}</span> ·{" "}
            {b.kind === "counter"
              ? "Counter sale"
              : b.kind === "recharge"
                ? "Membership recharge"
                : "Table session"}
          </p>
          <p>
            Closed {formatDateTime(b.closedAt, tz)} by {b.closedByName} · business date{" "}
            {b.businessDate}
          </p>
        </div>
        <div className="border-t pt-4">
          <BillLines lines={b.lines} />
        </div>
        <div className="flex items-baseline justify-between border-t pt-3">
          <span className="text-lg font-semibold">Total</span>
          <Money
            paise={b.totalPaise}
            className={`text-2xl font-bold ${b.status === "reversed" ? "line-through" : ""}`}
          />
        </div>
        <div className="grid gap-1 border-t pt-3 text-sm">
          <p className="font-semibold">Payments</p>
          {!b.payments.length && <p className="text-muted-foreground">None (₹0 bill)</p>}
          {b.payments.map((p) => (
            <p
              key={p.id}
              className={`flex justify-between ${p.reversedAt ? "text-muted-foreground line-through" : ""}`}
            >
              <span>
                {p.method.toUpperCase()}
                {p.reference ? ` · ${p.reference}` : ""}
              </span>
              <Money paise={p.amountPaise} />
            </p>
          ))}
        </div>
        {b.status === "reversed" && (
          <p className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            Reopened {formatDateTime(b.reversedAt, tz)} by {b.reversedByName}: {b.reverseReason}
          </p>
        )}
      </Card>
      <div className="flex flex-wrap gap-2">
        {b.sessionId && (
          <Link
            href={`/sessions/view/?id=${b.sessionId}`}
            className={buttonVariants({ variant: "outline" })}
          >
            Open session
          </Link>
        )}
        {me?.role === "admin" && b.status === "paid" && (
          <Button variant="outline" className="text-destructive" onClick={() => setReopening(true)}>
            <RotateCcw /> Reopen bill
          </Button>
        )}
      </div>
      {reopening && <ReopenDialog bill={b} onClose={() => setReopening(false)} />}
    </div>
  );
}

function FromQuery() {
  const id = useSearchParams().get("id");
  return id ? <BillScreen id={id} /> : <p className="text-muted-foreground">No bill selected.</p>;
}

export default function BillPage() {
  return (
    <Suspense fallback={<PageSpinner />}>
      <FromQuery />
    </Suspense>
  );
}
