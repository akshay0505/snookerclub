"use client";

import { parseRupeesToPaise } from "@snooker/billing-engine";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock, Ticket } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { api } from "@/lib/api";
import { useMe, useSettings } from "@/lib/auth";
import { errorCode, errorText } from "@/lib/errors";
import { useIdempotencyKey } from "@/lib/idempotency";
import { keys } from "@/lib/queries";
import type { Bill, BillEstimate, CreditInfo } from "@/lib/types";
import { clockText, clubClock, lastOccurrence } from "@/lib/zoned";
import { BillLines } from "../bill-lines";
import { Money } from "../money";
import { PaymentEntry, type PaymentState } from "../payment-entry";
import { RupeeInput } from "../rupee-input";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";
import { Select } from "../ui/select";
import { Switch } from "../ui/switch";
import { PageSpinner } from "../ui/spinner";
import { toast } from "../ui/toaster";

type Preview = {
  serverNow: string;
  version: number;
  customerName: string;
  /** Present only for a saved customer: credit is offered then. */
  credit: CreditInfo | null;
  /** Present when the customer has membership minutes this table can use. */
  membership: {
    customerId: string;
    availableMinutes: number;
    usableMinutes: number;
    applied: boolean;
  } | null;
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

/**
 * For a game that finished before staff could close it (internet down, or forgotten):
 * bill only up to when play really ended. Needs a reason; the change is audited.
 */
function EndTimeFields({
  serverNow,
  tz,
  time,
  reason,
  error,
  onChange,
}: {
  serverNow: number;
  tz: string;
  time: string | null;
  reason: string;
  error: string | null;
  onChange: (time: string | null, reason: string) => void;
}) {
  const shown = time ?? clubClock(serverNow, tz).time;
  const at = time ? lastOccurrence(time, serverNow, tz) : null;
  const ago = at ? Math.round((serverNow - at.getTime()) / 60_000) : 0;
  return (
    <details className="rounded-md border p-3" open={!!time}>
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-semibold">
        <Clock className="size-4" aria-hidden /> Game ended earlier?
      </summary>
      <div className="mt-3 grid gap-3">
        <p className="text-xs text-muted-foreground">
          If the bill could not be closed on time (internet down, or forgotten), set when play
          really ended. Only time up to then is charged.
        </p>
        <Field
          label="Ended at"
          htmlFor="ended-at"
          hint={
            error
              ? undefined
              : at
                ? `${clockText(at.getTime(), tz)}, ${ago} min ago`
                : "Now. Change it to charge less time."
          }
          error={error ?? undefined}
        >
          <Input
            id="ended-at"
            type="time"
            value={shown}
            onChange={(e) =>
              e.target.value &&
              onChange(
                e.target.value === clubClock(serverNow, tz).time ? null : e.target.value,
                reason,
              )
            }
          />
        </Field>
        {time && (
          <Field label="Why is the end time changed?" htmlFor="end-reason">
            <Input
              id="end-reason"
              value={reason}
              maxLength={300}
              placeholder="e.g. Internet was down"
              onChange={(e) => onChange(time, e.target.value)}
            />
          </Field>
        )}
        {time && (
          <button
            type="button"
            className="justify-self-start text-sm font-medium text-primary"
            onClick={() => onChange(null, "")}
          >
            Use the current time instead
          </button>
        )}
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

  // Membership minutes are applied only when staff switch this on.
  const [useMembership, setUseMembership] = useState(false);
  const tz = useSettings().data?.timezone ?? "Asia/Kolkata";
  const [end, setEnd] = useState<{ time: string | null; reason: string }>({
    time: null,
    reason: "",
  });
  // The server clock decides "today or yesterday" for the picked time.
  const [serverNow, setServerNow] = useState<number | null>(null);
  const endAt =
    end.time && serverNow !== null ? lastOccurrence(end.time, serverNow, tz).toISOString() : null;
  const endOk = !endAt || end.reason.trim().length >= 3;
  const adjOn = !!adjustment && adjustment.reason.trim().length >= 3;
  const params = new URLSearchParams();
  if (adjOn) {
    params.set("adjustmentPaise", String(adjustment.amountPaise));
    params.set("adjustmentReason", adjustment.reason);
  }
  if (useMembership) params.set("useMembership", "1");
  if (endAt) params.set("endedAt", endAt);
  const query = params.size ? `?${params}` : "";
  const preview = useQuery({
    queryKey: ["bill-preview", sessionId, query],
    queryFn: async () => {
      const r = await api<Preview>(`/sessions/${sessionId}/bill-preview${query}`);
      setServerNow((n) => n ?? Date.parse(r.serverNow));
      return r;
    },
    refetchInterval: 30_000,
    placeholderData: (prev) => prev,
  });

  const body = {
    version: preview.data?.version,
    payments: pay.payments,
    adjustment: adjOn ? adjustment : null,
    useMembership: useMembership && !!preview.data?.membership?.applied,
    ...(endAt ? { endedAt: endAt, endReason: end.reason.trim() } : {}),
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
            {preview.data?.membership && (
              <label
                className="flex items-center justify-between gap-3 rounded-md border border-primary/40 bg-accent/40 p-3"
                htmlFor="use-membership"
              >
                <span className="grid gap-0.5">
                  <span className="flex items-center gap-2 font-semibold">
                    <Ticket className="size-4 text-primary" aria-hidden /> Use membership
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {preview.data.membership.availableMinutes} min left · covers{" "}
                    {preview.data.membership.usableMinutes} min of this table
                  </span>
                </span>
                <Switch
                  id="use-membership"
                  aria-label="Use membership"
                  checked={useMembership}
                  onCheckedChange={setUseMembership}
                />
              </label>
            )}
            <BillLines lines={p.lines} />
            <div className="flex items-baseline justify-between border-t pt-3">
              <span className="text-lg font-semibold">Total</span>
              <Money paise={p.totalPaise} className="text-2xl font-bold" />
            </div>
            {serverNow !== null && (
              <EndTimeFields
                serverNow={serverNow}
                tz={tz}
                time={end.time}
                reason={end.reason}
                error={endAt && preview.error ? errorText(preview.error) : null}
                onChange={(time, reason) => setEnd({ time, reason })}
              />
            )}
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
              disabled={
                !pay.valid || preview.isFetching || preview.isError || !endOk || close.isPending
              }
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
