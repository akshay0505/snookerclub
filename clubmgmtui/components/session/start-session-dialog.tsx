"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { useSettings } from "@/lib/auth";
import { clockText, clubClock, lastOccurrence } from "@/lib/zoned";
import { errorText } from "@/lib/errors";
import { keys, useHeld } from "@/lib/queries";
import type { BoardTable, SessionDetail } from "@/lib/types";
import { CustomerPicker, type CustomerChoice } from "../customer-picker";
import { formatHoursMinutes, playedSeconds } from "@/lib/server-time";
import { Money } from "../money";
import { Button } from "../ui/button";
import { Dialog, DialogContent } from "../ui/dialog";
import { Input } from "../ui/input";
import { Field } from "../ui/label";

/** The API accepts a start up to 12 hours back. */
const MAX_BACK_MIN = 12 * 60;

export function StartSessionDialog({
  table,
  serverNow,
  onClose,
}: {
  table: BoardTable;
  serverNow: number;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const router = useRouter();
  const [customer, setCustomer] = useState<CustomerChoice>({
    customerId: null,
    walkInName: "",
    label: "",
  });
  const tz = useSettings().data?.timezone ?? "Asia/Kolkata";
  const nowTime = clubClock(serverNow, tz).time;
  // Null = "now". Picking a time fills it in; an untouched field starts the timer right now.
  const [picked, setPicked] = useState<string | null>(null);
  const time = picked ?? nowTime;
  const startAt = picked && picked !== nowTime ? lastOccurrence(picked, serverNow, tz) : null;
  const agoMinutes = startAt ? Math.round((serverNow - startAt.getTime()) / 60_000) : 0;
  const tooEarly = agoMinutes > MAX_BACK_MIN;

  const held = useHeld().data?.items ?? [];
  const carryOn = useMutation({
    mutationFn: (s: SessionDetail) =>
      api<{ serverNow: string; session: SessionDetail }>(`/sessions/${s.id}/resume`, {
        method: "POST",
        body: { tableId: table.id, version: s.version },
      }),
    onSuccess: (r) => {
      const { session } = r;
      qc.setQueryData(keys.session(session.id), r);
      qc.invalidateQueries({ queryKey: keys.board });
      onClose();
      router.push(`/sessions/view/?id=${session.id}`);
    },
    onError: () => qc.invalidateQueries({ queryKey: keys.board }),
  });

  const start = useMutation({
    mutationFn: () =>
      api<{ session: SessionDetail }>("/sessions", {
        method: "POST",
        body: {
          tableId: table.id,
          customerId: customer.customerId,
          walkInName: customer.customerId ? null : customer.walkInName.trim() || null,
          ...(startAt ? { startedAt: startAt.toISOString() } : {}),
        },
      }),
    onSuccess: ({ session }) => {
      qc.invalidateQueries({ queryKey: keys.board });
      onClose();
      router.push(`/sessions/view/?id=${session.id}`);
    },
    onError: () => qc.invalidateQueries({ queryKey: keys.board }),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={`Start ${table.name}`}
        description={`${table.tableTypeName}${table.ratePerHourPaise ? ` · ₹${table.ratePerHourPaise / 100}/hour` : ""}`}
      >
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start.mutate();
          }}
        >
          <Field label="Customer" htmlFor="customer">
            <CustomerPicker value={customer} onChange={setCustomer} />
          </Field>
          <Field
            label="Started at"
            htmlFor="started-at"
            hint={
              tooEarly
                ? undefined
                : startAt
                  ? `${clockText(startAt.getTime(), tz)}, ${agoMinutes} min ago`
                  : "Now. Change it if the game began before you tapped Start."
            }
            error={tooEarly ? "A start can be at most 12 hours ago" : undefined}
          >
            <Input
              id="started-at"
              type="time"
              value={time}
              onChange={(e) => e.target.value && setPicked(e.target.value)}
              required
            />
          </Field>
          {held.length > 0 && (
            <section aria-label="Carry on a stopped game" className="grid gap-2 border-t pt-3">
              <p className="text-sm font-medium">
                Or carry on a stopped game here (one bill at the end)
              </p>
              {held.map((s) => (
                <Button
                  key={s.id}
                  type="button"
                  variant="outline"
                  className="h-auto min-h-12 justify-between py-2"
                  disabled={carryOn.isPending || start.isPending}
                  onClick={() => carryOn.mutate(s)}
                  aria-label={`Carry on ${s.customerName}'s game`}
                >
                  <span className="truncate">{s.customerName}</span>
                  <span className="text-sm font-normal text-muted-foreground">
                    {formatHoursMinutes(playedSeconds(s.segments, serverNow))} played ·{" "}
                    <Money paise={s.estimate?.totalPaise} />
                  </span>
                </Button>
              ))}
              {carryOn.error && (
                <p className="text-sm text-destructive" role="alert">
                  {errorText(carryOn.error)}
                </p>
              )}
            </section>
          )}
          {start.error && (
            <p className="text-sm text-destructive" role="alert">
              {errorText(start.error)}
            </p>
          )}
          {!table.ratePerHourPaise && (
            <p className="text-sm text-warning">No rate is set for this table type yet.</p>
          )}
          <Button type="submit" size="lg" loading={start.isPending} disabled={tooEarly}>
            Start timer
            {table.ratePerHourPaise ? (
              <>
                {" "}
                · <Money paise={table.ratePerHourPaise} />
                /h
              </>
            ) : null}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
