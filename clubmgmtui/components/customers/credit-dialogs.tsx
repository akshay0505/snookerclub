"use client";

import { formatPaise, parseRupeesToPaise } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { errorText } from "@/lib/errors";
import { useIdempotencyKey } from "@/lib/idempotency";
import { keys } from "@/lib/queries";
import type { Customer } from "@/lib/types";
import { paiseToText, RupeeInput } from "../rupee-input";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { toast } from "../ui/toaster";

function useRefreshCustomer(id: string) {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: keys.customer(id) });
    qc.invalidateQueries({ queryKey: ["customer-ledger", id] });
    qc.invalidateQueries({ queryKey: ["customers"] });
    qc.invalidateQueries({ queryKey: keys.creditSummary });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
}

/** Money received against the balance. Full or part; never more than is due. */
export function SettleDialog({ customer, onClose }: { customer: Customer; onClose: () => void }) {
  const due = customer.duePaise ?? 0;
  const refresh = useRefreshCustomer(customer.id);
  const [text, setText] = useState(paiseToText(due));
  const [method, setMethod] = useState<"cash" | "upi">("cash");
  const [reference, setReference] = useState("");
  const amount = parseRupeesToPaise(text);
  const tooMuch = amount !== null && amount > due;
  const body = { amountPaise: amount, method, reference: reference.trim() || null };
  const idem = useIdempotencyKey(body);

  const settle = useMutation({
    mutationFn: () =>
      api<{ duePaise: number }>(`/customers/${customer.id}/settlements`, {
        method: "POST",
        body,
        idempotencyKey: idem.key,
      }),
    onSuccess: ({ duePaise }) => {
      refresh();
      toast.success(
        duePaise
          ? `Received. ${customer.name} still owes ${formatPaise(duePaise)}`
          : `Received. ${customer.name} owes nothing now`,
      );
      onClose();
    },
  });

  return (
    <Dialog open onOpenChange={(o) => !o && !settle.isPending && onClose()}>
      <DialogContent title={`Settle · ${customer.name}`} description={`Owes ${formatPaise(due)}`}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            settle.mutate();
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" variant="outline" onClick={() => setText(paiseToText(due))}>
              Full due
            </Button>
            <Button
              type="button"
              variant="outline"
              onClick={() => setText(paiseToText(Math.round(due / 2)))}
            >
              Half
            </Button>
          </div>
          <Field
            label="Amount received"
            htmlFor="settle-amount"
            error={tooMuch ? `At most ${formatPaise(due)}` : undefined}
          >
            <RupeeInput
              id="settle-amount"
              value={text}
              onChange={(t) => setText(t)}
              aria-invalid={tooMuch}
            />
          </Field>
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
            <Field label="UPI reference (optional)" htmlFor="settle-ref">
              <Input
                id="settle-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                maxLength={60}
              />
            </Field>
          )}
          {settle.error && <p className="text-sm text-destructive">{errorText(settle.error)}</p>}
          <Button
            type="submit"
            size="lg"
            loading={settle.isPending}
            disabled={!amount || tooMuch || settle.isPending}
          >
            Record {amount ? formatPaise(amount) : ""} received
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CreditLimitDialog({
  customer,
  onClose,
}: {
  customer: Customer;
  onClose: () => void;
}) {
  const refresh = useRefreshCustomer(customer.id);
  const [unlimited, setUnlimited] = useState(customer.creditLimitPaise == null);
  const [text, setText] = useState(
    customer.creditLimitPaise != null ? paiseToText(customer.creditLimitPaise) : "",
  );
  const amount = parseRupeesToPaise(text);
  const save = useMutation({
    mutationFn: () =>
      api(`/customers/${customer.id}`, {
        method: "PATCH",
        body: { creditLimitPaise: unlimited ? null : amount },
      }),
    onSuccess: () => {
      refresh();
      toast.success("Credit limit saved");
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Credit limit · ${customer.name}`}
        description="New credit is refused once the amount due would go above the limit."
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <label className="flex min-h-11 items-center justify-between rounded-md border px-3 text-sm font-medium">
            No limit
            <input
              type="checkbox"
              className="size-5 accent-[var(--primary)]"
              checked={unlimited}
              onChange={(e) => setUnlimited(e.target.checked)}
            />
          </label>
          {!unlimited && (
            <Field label="Limit" htmlFor="limit-amount" hint="₹0 means no credit at all">
              <RupeeInput id="limit-amount" value={text} onChange={(t) => setText(t)} />
            </Field>
          )}
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button type="submit" loading={save.isPending} disabled={!unlimited && amount === null}>
            Save limit
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Admin: adjustment (either direction) or write-off, both with a reason. */
export function CorrectionDialog({
  customer,
  kind,
  onClose,
}: {
  customer: Customer;
  kind: "adjust" | "writeoff";
  onClose: () => void;
}) {
  const refresh = useRefreshCustomer(customer.id);
  const [sign, setSign] = useState<"+" | "-">(kind === "writeoff" ? "-" : "+");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const amount = parseRupeesToPaise(text);
  const save = useMutation({
    mutationFn: () =>
      kind === "writeoff"
        ? api(`/customers/${customer.id}/writeoffs`, {
            method: "POST",
            body: { amountPaise: amount, reason: reason.trim() },
          })
        : api(`/customers/${customer.id}/adjustments`, {
            method: "POST",
            body: { deltaPaise: sign === "-" ? -amount! : amount, reason: reason.trim() },
          }),
    onSuccess: () => {
      refresh();
      toast.success(kind === "writeoff" ? "Written off" : "Adjustment saved");
      onClose();
    },
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`${kind === "writeoff" ? "Write off" : "Adjust"} · ${customer.name}`}
        description={`Owes ${formatPaise(customer.duePaise ?? 0)}. Recorded with your name and reason.`}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          {kind === "adjust" && (
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Direction">
              {(["+", "-"] as const).map((s) => (
                <Button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={sign === s}
                  variant={sign === s ? "default" : "outline"}
                  onClick={() => setSign(s)}
                >
                  {s === "+" ? "Add to due" : "Reduce due"}
                </Button>
              ))}
            </div>
          )}
          <Field label="Amount" htmlFor="corr-amount">
            <RupeeInput id="corr-amount" value={text} onChange={(t) => setText(t)} />
          </Field>
          <Field label="Reason" htmlFor="corr-reason">
            <Input
              id="corr-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={300}
            />
          </Field>
          {save.error && <p className="text-sm text-destructive">{errorText(save.error)}</p>}
          <Button
            type="submit"
            variant={kind === "writeoff" ? "destructive" : "default"}
            loading={save.isPending}
            disabled={!amount || reason.trim().length < 3}
          >
            {kind === "writeoff" ? "Write off" : "Save adjustment"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
