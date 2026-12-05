"use client";

import { formatPaise, parseRupeesToPaise } from "@snooker/billing-engine";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { DataTable } from "@/components/dashboard/charts";
import { RequireRole } from "@/components/require-role";
import { RupeeInput } from "@/components/rupee-input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { PageSpinner } from "@/components/ui/spinner";
import { toast } from "@/components/ui/toaster";
import { api } from "@/lib/api";
import { useDash, type Today } from "@/lib/dashboard";
import { errorText } from "@/lib/errors";

interface Closing {
  differencePaise: number;
  differenceText: string;
  expectedCashPaise: number;
  countedCashPaise: number;
  expectedUpiPaise: number;
  notes: string | null;
  closedAt: string;
  closedByName: string | null;
  reopenedAt: string | null;
  reopenReason: string | null;
  businessDate: string;
}
interface DayView {
  businessDate: string;
  isToday: boolean;
  status: "open" | "closed" | "reopened";
  expected: {
    cash: {
      openingFloatPaise: number;
      cashSalesPaise: number;
      cashMembershipPaise: number;
      cashSettlementsPaise: number;
      cashOutPaise: number;
      cashInPaise: number;
      expectedPaise: number;
    };
    upi: {
      upiSalesPaise: number;
      upiMembershipPaise: number;
      upiSettlementsPaise: number;
      expectedPaise: number;
    };
    creditSalesPaise: number;
  };
  closing: Closing | null;
  entries: {
    id: string;
    type: "float" | "cash_out" | "cash_in";
    amountPaise: number;
    reason: string | null;
    createdByName: string | null;
  }[];
  reopenedAfterClosing: { id: string; billNumber: string }[];
}

const ENTRY_LABEL = {
  float: "Opening float",
  cash_out: "Cash paid out",
  cash_in: "Cash put in",
} as const;

function CashEntryForm({ date, onSaved }: { date: string; onSaved: () => void }) {
  const [type, setType] = useState<"float" | "cash_out" | "cash_in">("float");
  const [text, setText] = useState("");
  const [reason, setReason] = useState("");
  const amount = parseRupeesToPaise(text);
  const save = useMutation({
    mutationFn: () =>
      api("/cash-entries", {
        method: "POST",
        body: { businessDate: date, type, amountPaise: amount, reason: reason.trim() || null },
      }),
    onSuccess: () => {
      setText("");
      setReason("");
      toast.success(`${ENTRY_LABEL[type]} saved`);
      onSaved();
    },
  });
  return (
    <form
      className="grid gap-3 sm:grid-cols-[auto_8rem_1fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label="Type" htmlFor="ce-type">
        <Select id="ce-type" value={type} onChange={(e) => setType(e.target.value as typeof type)}>
          {Object.entries(ENTRY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Amount" htmlFor="ce-amount">
        <RupeeInput id="ce-amount" value={text} onChange={setText} />
      </Field>
      <Field label={type === "float" ? "Note (optional)" : "What for"} htmlFor="ce-reason">
        <Input
          id="ce-reason"
          value={reason}
          maxLength={200}
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
      <Button
        type="submit"
        loading={save.isPending}
        disabled={!amount || (type !== "float" && !reason.trim())}
      >
        Add
      </Button>
      {save.error && (
        <p className="text-sm text-destructive sm:col-span-4">{errorText(save.error)}</p>
      )}
    </form>
  );
}

function DayClosing({ date }: { date: string }) {
  const qc = useQueryClient();
  const { data, error } = useDash<DayView>(`/day-closing/${date}`);
  const [counted, setCounted] = useState("");
  const [notes, setNotes] = useState("");
  const [reopenReason, setReopenReason] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["dashboard"] });
  const countedPaise = parseRupeesToPaise(counted) ?? (counted.trim() === "0" ? 0 : null);
  const close = useMutation({
    mutationFn: () =>
      api<DayView>(`/day-closing/${date}`, {
        method: "POST",
        body: { countedCashPaise: countedPaise, notes: notes.trim() || null },
      }),
    onSuccess: (v) => {
      refresh();
      toast.success(`Day closed: ${v.closing?.differenceText}`);
    },
  });
  const reopen = useMutation({
    mutationFn: () =>
      api(`/day-closing/${date}/reopen`, { method: "POST", body: { reason: reopenReason } }),
    onSuccess: () => {
      setReopenReason("");
      refresh();
      toast.success("Day reopened");
    },
  });
  if (error) return <p className="text-destructive">{errorText(error)}</p>;
  if (!data) return <PageSpinner />;
  const c = data.expected.cash;
  const u = data.expected.upi;
  const diff = countedPaise === null ? null : countedPaise - c.expectedPaise;

  return (
    <div className="grid gap-4">
      <Card className="grid gap-3 p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Expected in the till</h2>
          <Badge
            variant={
              data.status === "closed"
                ? "default"
                : data.status === "reopened"
                  ? "warning"
                  : "muted"
            }
          >
            {data.status === "closed"
              ? "Closed"
              : data.status === "reopened"
                ? "Reopened"
                : "Not closed"}
          </Badge>
        </div>
        <DataTable
          head={["Cash", "Amount"]}
          rows={[
            ["Opening float", formatPaise(c.openingFloatPaise)],
            ["+ Cash on bills", formatPaise(c.cashSalesPaise)],
            ["+ Cash for membership plans", formatPaise(c.cashMembershipPaise)],
            ["+ Cash credit settlements", formatPaise(c.cashSettlementsPaise)],
            ["+ Cash put in", formatPaise(c.cashInPaise)],
            ["− Cash paid out", formatPaise(c.cashOutPaise)],
            ["= Expected cash", formatPaise(c.expectedPaise)],
          ]}
        />
        <p className="text-sm" data-testid="expected-upi">
          Expected UPI (match with your UPI statement): <b>{formatPaise(u.expectedPaise)}</b>
          <span className="text-muted-foreground">
            {" "}
            · bills {formatPaise(u.upiSalesPaise)} · plans {formatPaise(u.upiMembershipPaise)} ·
            settlements {formatPaise(u.upiSettlementsPaise)}
          </span>
        </p>
        <p className="text-xs text-muted-foreground">
          Sold on credit (not in the till): {formatPaise(data.expected.creditSalesPaise)}
        </p>
      </Card>

      {data.reopenedAfterClosing.length > 0 && (
        <p
          className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning"
          role="alert"
        >
          Bills reopened after this day was closed:{" "}
          {data.reopenedAfterClosing.map((b) => b.billNumber).join(", ")}. The counted cash may no
          longer match. Reopen the day and close it again.
        </p>
      )}

      <Card className="grid gap-3 p-4">
        <h2 className="font-semibold">Cash in and out of the till</h2>
        {data.entries.length > 0 && (
          <DataTable
            head={["Entry", "Amount", "By"]}
            rows={data.entries.map((e) => [
              `${ENTRY_LABEL[e.type]}${e.reason ? ` · ${e.reason}` : ""}`,
              formatPaise(e.amountPaise),
              e.createdByName ?? "",
            ])}
          />
        )}
        {data.status !== "closed" && <CashEntryForm date={date} onSaved={refresh} />}
      </Card>

      {data.status === "closed" && data.closing ? (
        <Card className="grid gap-3 p-4">
          <h2 className="font-semibold">Closed</h2>
          <p className="text-2xl font-bold" data-testid="cash-difference">
            {data.closing.differenceText}
          </p>
          <p className="text-sm text-muted-foreground">
            Counted {formatPaise(data.closing.countedCashPaise)} against{" "}
            {formatPaise(data.closing.expectedCashPaise)} expected · by{" "}
            {data.closing.closedByName ?? "—"}
            {data.closing.notes ? ` · ${data.closing.notes}` : ""}
          </p>
          <form
            className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              reopen.mutate();
            }}
          >
            <Field label="Reopen this day: reason" htmlFor="reopen-reason">
              <Input
                id="reopen-reason"
                value={reopenReason}
                maxLength={300}
                onChange={(e) => setReopenReason(e.target.value)}
              />
            </Field>
            <Button
              type="submit"
              variant="outline"
              loading={reopen.isPending}
              disabled={reopenReason.trim().length < 3}
            >
              Reopen day
            </Button>
            {reopen.error && <p className="text-sm text-destructive">{errorText(reopen.error)}</p>}
          </form>
        </Card>
      ) : (
        <Card className="grid gap-3 p-4">
          <h2 className="font-semibold">Close the day</h2>
          {data.closing?.reopenReason && (
            <p className="text-xs text-muted-foreground">Reopened: {data.closing.reopenReason}</p>
          )}
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              close.mutate();
            }}
          >
            <Field label="Cash counted in the till" htmlFor="counted">
              <RupeeInput id="counted" value={counted} onChange={setCounted} />
            </Field>
            {diff !== null && (
              <p className="text-sm">
                {diff === 0
                  ? "Matches the expected cash"
                  : `${formatPaise(Math.abs(diff))} ${diff < 0 ? "short" : "over"}`}
              </p>
            )}
            <Field label="Notes (optional)" htmlFor="close-notes">
              <Input
                id="close-notes"
                value={notes}
                maxLength={300}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            {close.error && <p className="text-sm text-destructive">{errorText(close.error)}</p>}
            <Button
              type="submit"
              loading={close.isPending}
              disabled={countedPaise === null}
              className="justify-self-start"
            >
              Close {data.businessDate}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}

function History() {
  const { data } = useDash<{ items: Closing[] }>("/day-closings");
  if (!data?.items.length) return null;
  return (
    <Card className="grid gap-2 p-4">
      <h2 className="font-semibold">Recent closings</h2>
      <DataTable
        head={["Day", "Expected", "Counted", "Difference"]}
        rows={data.items.map((c) => [
          `${c.businessDate}${c.reopenedAt ? " (reopened)" : ""}`,
          formatPaise(c.expectedCashPaise),
          formatPaise(c.countedCashPaise),
          c.differenceText,
        ])}
      />
    </Card>
  );
}

function Screen() {
  const params = useSearchParams();
  const router = useRouter();
  const today = useDash<Today>("/dashboard/today");
  const date = params.get("date") ?? today.data?.businessDate;
  return (
    <>
      <PageHeader
        title="Day closing"
        text="Match the cash in the till with what the system expects."
        action={
          <Input
            type="date"
            aria-label="Business day"
            value={date ?? ""}
            max={today.data?.businessDate}
            onChange={(e) =>
              e.target.value && router.replace(`/day-closing/?date=${e.target.value}`)
            }
            className="w-44"
          />
        }
      />
      {date ? (
        <div className="grid gap-4">
          <DayClosing key={date} date={date} />
          <History />
        </div>
      ) : (
        <PageSpinner />
      )}
    </>
  );
}

export default function DayClosingPage() {
  return (
    <RequireRole roles={["admin"]}>
      <Suspense fallback={<PageSpinner />}>
        <Screen />
      </Suspense>
    </RequireRole>
  );
}
