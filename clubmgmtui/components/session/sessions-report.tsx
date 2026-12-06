"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useMe, useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { POLL_MS } from "@/lib/queries";
import { clockText } from "@/lib/zoned";
import { Money } from "../money";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Spinner } from "../ui/spinner";
import { ItemsPopover } from "./items-popover";
import { Table, TBody, Td, Th, THead, Tr } from "../ui/table";

export interface SessionReportRow {
  sessionId: string;
  billId: string | null;
  billNumber: string | null;
  status: "closed" | "open" | "paused" | "held" | "reopened";
  businessDate: string;
  customerName: string;
  tables: string[];
  startedAt: string;
  endedAt: string | null;
  playedMinutes: number;
  tableChargePaise: number;
  freeMinutes: number;
  membershipPaise: number;
  discountPaise: number;
  items: { name: string; quantity: number; amountPaise: number }[];
  itemsPaise: number;
  adjustmentPaise: number;
  totalPaise: number;
  cashPaise: number;
  upiPaise: number;
  creditPaise: number;
  paymentMethods: string[];
}

interface Report {
  from: string;
  to: string;
  today: string;
  rows: SessionReportRow[];
  totals: Omit<
    SessionReportRow,
    | "sessionId"
    | "billId"
    | "billNumber"
    | "status"
    | "businessDate"
    | "customerName"
    | "tables"
    | "startedAt"
    | "endedAt"
    | "items"
    | "paymentMethods"
  > & { sessions: number };
}

/** What each session status is called in the Status column, and its colour. */
const STATUS: Record<
  SessionReportRow["status"],
  { label: string; variant: "default" | "warning" | "muted" }
> = {
  closed: { label: "Paid", variant: "muted" },
  open: { label: "Playing", variant: "default" },
  paused: { label: "Paused", variant: "warning" },
  held: { label: "Stopped", variant: "warning" },
  reopened: { label: "Reopened", variant: "warning" },
};
const METHOD: Record<string, string> = { cash: "Cash", upi: "UPI", credit: "Credit" };

/** 75 → "1h 15m". */
const played = (m: number) => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`);
/** Zero shows as a dash, so the columns that matter stand out. */
const Amount = ({ paise }: { paise: number }) =>
  paise ? <Money paise={paise} /> : <span className="text-muted-foreground">—</span>;

/** Every table session for a date range: what was played, what it cost and how it was paid. */
export function SessionsReport() {
  const isAdmin = useMe().data?.role === "admin";
  const tz = useSettings().data?.timezone ?? "Asia/Kolkata";
  const [range, setRange] = useState<{ from?: string; to?: string }>({});
  const qs = new URLSearchParams(
    Object.entries(range).filter((e): e is [string, string] => !!e[1]),
  ).toString();
  const { data, error, isPending } = useQuery({
    // Under "board", so every board refresh (start, close, stop) refreshes this list too.
    queryKey: ["board", "sessions-report", range.from ?? "", range.to ?? ""],
    queryFn: () => api<Report>(`/sessions/report${qs ? `?${qs}` : ""}`),
    refetchInterval: POLL_MS * 2,
  });
  const from = range.from ?? data?.from ?? "";
  const to = range.to ?? data?.to ?? "";
  const manyDays = !!data && data.from !== data.to;
  const when = (iso: string) =>
    manyDays
      ? `${new Intl.DateTimeFormat("en-IN", { timeZone: tz, day: "numeric", month: "short" }).format(new Date(iso))}, ${clockText(iso, tz)}`
      : clockText(iso, tz);

  return (
    <section className="mt-8 grid gap-3" aria-label="Sessions">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-lg font-bold">Sessions</h2>
        {isAdmin ? (
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <label className="grid gap-1">
              <span className="text-xs text-muted-foreground">From</span>
              <Input
                type="date"
                aria-label="From date"
                value={from}
                max={data?.today}
                onChange={(e) =>
                  e.target.value &&
                  setRange({
                    from: e.target.value,
                    to: to && to >= e.target.value ? to : e.target.value,
                  })
                }
                className="h-10 w-40"
              />
            </label>
            <label className="grid gap-1">
              <span className="text-xs text-muted-foreground">To</span>
              <Input
                type="date"
                aria-label="To date"
                value={to}
                min={from}
                max={data?.today}
                onChange={(e) => e.target.value && setRange({ from, to: e.target.value })}
                className="h-10 w-40"
              />
            </label>
            {(range.from || range.to) && (
              <button
                type="button"
                className="h-10 px-2 text-sm font-medium text-primary"
                onClick={() => setRange({})}
              >
                Today
              </button>
            )}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Today</p>
        )}
      </div>

      {isPending ? (
        <Spinner />
      ) : error ? (
        <p className="text-sm text-destructive">{errorText(error)}</p>
      ) : !data.rows.length ? (
        <p className="rounded-lg border bg-card p-6 text-center text-sm text-muted-foreground">
          No sessions {data.from === data.to ? "on this day" : "in these days"}.
        </p>
      ) : (
        <Table aria-label="Sessions list" className="whitespace-nowrap">
          <THead>
            <Tr>
              <Th className="sticky left-0 z-10 bg-muted">Customer</Th>
              <Th>Status</Th>
              <Th>Table</Th>
              <Th>Start</Th>
              <Th>End</Th>
              <Th className="text-right">Played</Th>
              <Th className="text-right">Table charge</Th>
              <Th className="text-right">Free min</Th>
              <Th className="text-right">Membership</Th>
              <Th className="text-right">Discount</Th>
              <Th className="text-right">Extra items</Th>
              <Th className="text-right">Total</Th>
              <Th className="text-right">Paid</Th>
              <Th className="text-right">Credit</Th>
              <Th>Payment</Th>
            </Tr>
          </THead>
          <TBody>
            {data.rows.map((r) => {
              const live = r.status !== "closed";
              return (
                <Tr key={r.sessionId} className={live ? "bg-accent/40" : undefined}>
                  <Td className="sticky left-0 z-10 max-w-32 bg-card shadow-[1px_0_0_var(--border)] sm:max-w-56">
                    <Link
                      href={
                        r.billId
                          ? `/bills/view/?id=${r.billId}`
                          : `/sessions/view/?id=${r.sessionId}`
                      }
                      className="block truncate font-semibold hover:underline"
                      title={r.customerName}
                    >
                      {r.customerName}
                    </Link>
                  </Td>
                  <Td>
                    <Badge variant={STATUS[r.status].variant}>{STATUS[r.status].label}</Badge>
                  </Td>
                  <Td>{r.tables.join(", ")}</Td>
                  <Td className="tabular-nums">{when(r.startedAt)}</Td>
                  <Td className="tabular-nums">
                    {r.endedAt ? when(r.endedAt) : <span className="text-muted-foreground">—</span>}
                  </Td>
                  <Td className="text-right tabular-nums">{played(r.playedMinutes)}</Td>
                  <Td className="text-right">
                    <Money paise={r.tableChargePaise} />
                  </Td>
                  <Td className="text-right tabular-nums">
                    {r.freeMinutes || <span className="text-muted-foreground">—</span>}
                  </Td>
                  <Td className="text-right">
                    <Amount paise={r.membershipPaise} />
                  </Td>
                  <Td className="text-right">
                    <Amount paise={r.discountPaise} />
                  </Td>
                  <Td className="text-right">
                    {r.items.length ? (
                      <ItemsPopover items={r.items} totalPaise={r.itemsPaise} />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Td>
                  <Td className="text-right font-bold">
                    <Money paise={r.totalPaise} />
                  </Td>
                  <Td className="text-right">
                    <Amount paise={r.cashPaise + r.upiPaise} />
                  </Td>
                  <Td className="text-right">
                    {r.creditPaise ? (
                      <Money paise={r.creditPaise} className="font-semibold text-warning" />
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </Td>
                  <Td>
                    {live ? (
                      <span className="text-muted-foreground">Not paid yet</span>
                    ) : (
                      r.paymentMethods.map((m) => METHOD[m] ?? m).join(" + ")
                    )}
                  </Td>
                </Tr>
              );
            })}
          </TBody>
          <tfoot className="border-t-2 bg-muted/60 font-semibold">
            <Tr>
              <Td className="sticky left-0 z-10 bg-muted">
                {data.totals.sessions} paid {data.totals.sessions === 1 ? "session" : "sessions"}
              </Td>
              <Td colSpan={4} />
              <Td className="text-right tabular-nums">{played(data.totals.playedMinutes)}</Td>
              <Td className="text-right">
                <Money paise={data.totals.tableChargePaise} />
              </Td>
              <Td className="text-right tabular-nums">{data.totals.freeMinutes || "—"}</Td>
              <Td className="text-right">
                <Amount paise={data.totals.membershipPaise} />
              </Td>
              <Td className="text-right">
                <Amount paise={data.totals.discountPaise} />
              </Td>
              <Td className="text-right">
                <Amount paise={data.totals.itemsPaise} />
              </Td>
              <Td className="text-right">
                <Money paise={data.totals.totalPaise} />
              </Td>
              <Td className="text-right">
                <Amount paise={data.totals.cashPaise + data.totals.upiPaise} />
              </Td>
              <Td className="text-right">
                <Amount paise={data.totals.creditPaise} />
              </Td>
              <Td className="text-xs font-normal text-muted-foreground">
                Cash <Money paise={data.totals.cashPaise} /> · UPI{" "}
                <Money paise={data.totals.upiPaise} />
              </Td>
            </Tr>
          </tfoot>
        </Table>
      )}
    </section>
  );
}
