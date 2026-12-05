"use client";

import { parseRupeesToPaise } from "@snooker/billing-engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { api } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { errorCode, errorText } from "@/lib/errors";
import { useIdempotencyKey } from "@/lib/idempotency";
import { keys } from "@/lib/queries";
import type { Bill, BillEstimate, CreditInfo } from "@/lib/types";
import { BillLines } from "../bill-lines";
import { Money } from "../money";
import { PaymentEntry, type PaymentState } from "../payment-entry";
import { RupeeInput } from "../rupee-input";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { Select } from "../ui/select";
import { PageSpinner } from "../ui/spinner";
import { toast } from "../ui/toaster";

type Preview = {
  serverNow: string;
  version: number;
  customerName: string;
  /** Present only for a saved customer: credit is offered then. */
  credit: CreditInfo | null;
  preview: BillEstimate;
};

/** Admin-only adjustment controls. Workers never see them (and the API refuses them anyway). */
function AdjustmentFields({
  onChange,
}: {
  onChange: (a: { amountPaise: number; reason: string } | null) => void;
}) {
  const [sign, setSign] = useState<"-" | "+">("-");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const push = (s: "-" | "+", paise: number | null, r: string) =>
    onChange(paise ? { amountPaise: s === "-" ? -paise : paise, reason: r } : null);
  return (
    <details className="rounded-md border p-3">
      <summary className="cursor-pointer text-sm font-semibold">Adjustment (admin)</summary>
      <div className="mt-3 grid gap-3">
        <div className="grid grid-cols-[7rem_1fr] gap-2">
          <Select
            aria-label="Adjustment type"
            value={sign}
            onChange={(e) => {
              const s = e.target.value as "-" | "+";
              setSign(s);
              push(s, parseRupeesToPaise(text), reason);
            }}
          >
            <option value="-">Reduce</option>
            <option value="+">Add</option>
          </Select>
          <RupeeInput
            aria-label="Adjustment amount"
            value={text}
            onChange={(t, p) => {
              setText(t);
              push(sign, p, reason);
            }}
          />
        </div>
        <Field label="Reason" htmlFor="adj-reason">
          <Input
            id="adj-reason"
            value={reason}
            maxLength={300}
            onChange={(e) => {
              setReason(e.target.value);
              push(sign, parseRupeesToPaise(text), e.target.value);
            }}
          />
        </Field>
      </div>
    </details>
  );
}

export function CloseDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const router = useRouter();
  const { data: me } = useMe();
  const [adjustment, setAdjustment] = useState<{ amountPaise: number; reason: string } | null>(
    null,
  );
  const [pay, setPay] = useState<PaymentState>({ payments: [], remainingPaise: 0, valid: false });
  const onPay = useCallback((s: PaymentState) => setPay(s), []);

  const adjQuery =
    adjustment && adjustment.reason.trim().length >= 3
      ? `?adjustmentPaise=${adjustment.amountPaise}&adjustmentReason=${encodeURIComponent(adjustment.reason)}`
      : "";
  const preview = useQuery({
    queryKey: ["bill-preview", sessionId, adjQuery],
    queryFn: () => api<Preview>(`/sessions/${sessionId}/bill-preview${adjQuery}`),
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });

  const body = {
    version: preview.data?.version,
    payments: pay.payments,
    adjustment: adjQuery ? adjustment : null,
  };
  const idem = useIdempotencyKey(body);

  const close = useMutation({
    mutationFn: () =>
      api<{ bill: Bill }>(`/sessions/${sessionId}/close`, {
        method: "POST",
        body,
        idempotencyKey: idem.key,
      }),
    onSuccess: ({ bill }) => {
      qc.invalidateQueries({ queryKey: keys.board });
      qc.invalidateQueries({ queryKey: keys.session(sessionId) });
      qc.invalidateQueries({ queryKey: ["bills"] });
      toast.success(`Bill ${bill.billNumber} saved`);
      onClose();
      router.push(`/bills/view/?id=${bill.id}`);
    },
    onError: (err) => {
      if (errorCode(err) === "VERSION_MISMATCH" || errorCode(err) === "PAYMENT_MISMATCH")
        preview.refetch();
    },
  });

  const p = preview.data?.preview;
  return (
    <Dialog open onOpenChange={(o) => !o && !close.isPending && onClose()}>
      <DialogContent
        title="Close and pay"
        description={preview.data?.customerName}
        className="sm:max-w-lg"
      >
        {!p ? (
          preview.error ? (
            <p className="text-destructive">{errorText(preview.error)}</p>
          ) : (
            <PageSpinner />
          )
        ) : (
          <div className="grid gap-4">
            <BillLines lines={p.lines} />
            <div className="flex items-baseline justify-between border-t pt-3">
              <span className="text-lg font-semibold">Total</span>
              <Money paise={p.totalPaise} className="text-2xl font-bold" />
            </div>
            {me?.role === "admin" && <AdjustmentFields onChange={setAdjustment} />}
            <PaymentEntry
              key={p.totalPaise}
              totalPaise={p.totalPaise}
              onChange={onPay}
              credit={preview.data?.credit}
            />
            {close.error && (
              <p className="text-sm text-destructive" role="alert">
                {errorText(close.error)}
              </p>
            )}
            <Button
              size="lg"
              loading={close.isPending}
              disabled={!pay.valid || preview.isFetching || close.isPending}
              onClick={() => close.mutate()}
            >
              Confirm payment · <Money paise={p.totalPaise} />
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
