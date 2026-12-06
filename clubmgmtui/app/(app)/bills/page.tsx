"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { Receipt } from "lucide-react";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { Money } from "@/components/money";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { PageSpinner } from "@/components/ui/spinner";
import { api } from "@/lib/api";
import { useMe, useSettings } from "@/lib/auth";
import { errorText } from "@/lib/errors";
import { keys } from "@/lib/queries";
import type { BillList } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";

export default function BillsPage() {
  const { data: me } = useMe();
  const { data: settings } = useSettings();
  const [date, setDate] = useState<string | undefined>(undefined);
  const { data, isPending, error } = useQuery({
    queryKey: keys.bills(date),
    queryFn: () => api<BillList>(`/bills${date ? `?date=${date}` : ""}`),
    refetchInterval: 30_000,
  });
  const time = (iso: string) =>
    new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: settings?.timezone }).format(
      new Date(iso),
    );

  return (
    <>
      <PageHeader
        title={data?.isToday === false ? "Bills" : "Today's bills"}
        text={data ? `Business date ${data.businessDate}` : undefined}
        action={
          me?.role === "admin" && (
            <Input
              type="date"
              aria-label="Business date"
              className="w-auto"
              value={date ?? data?.businessDate ?? ""}
              onChange={(e) => setDate(e.target.value || undefined)}
            />
          )
        }
      />
      {isPending ? (
        <PageSpinner />
      ) : error ? (
        <p className="text-destructive">{errorText(error)}</p>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: "Sales", paise: data.summary.totalPaise, strong: true },
              { label: "Cash", paise: data.summary.cashPaise },
              { label: "UPI", paise: data.summary.upiPaise },
              { label: "On credit", paise: data.summary.creditPaise ?? 0 },
              { label: "Memberships", paise: data.summary.rechargePaise ?? 0 },
            ].map((s) => (
              <Card key={s.label} className="p-3">
                <p className="text-xs text-muted-foreground">{s.label}</p>
                <Money
                  paise={s.paise}
                  className={s.strong ? "text-xl font-bold" : "text-lg font-semibold"}
                />
              </Card>
            ))}
            <Card className="p-3">
              <p className="text-xs text-muted-foreground">Bills</p>
              <p className="text-lg font-semibold">
                {data.summary.billCount}
                {data.summary.reversedCount ? (
                  <span className="text-sm font-normal text-muted-foreground">
                    {" "}
                    · {data.summary.reversedCount} reopened
                  </span>
                ) : null}
              </p>
            </Card>
          </div>
          {!data.items.length ? (
            <EmptyState
              icon={Receipt}
              title="No bills yet"
              text="Closed sessions and counter sales show up here."
            />
          ) : (
            <ul className="grid gap-2">
              {data.items.map((b) => (
                <li key={b.id}>
                  <Link href={`/bills/view/?id=${b.id}`}>
                    <Card
                      className={`flex items-center justify-between gap-3 p-4 hover:bg-muted/50 ${b.status === "reversed" ? "opacity-60" : ""}`}
                    >
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-2 font-semibold">
                          {b.billNumber}
                          <span className="font-normal text-muted-foreground">
                            {b.kind === "counter"
                              ? "Counter"
                              : b.kind === "recharge"
                                ? "Recharge"
                                : b.tableName}
                          </span>
                          {b.status === "reversed" && <Badge variant="destructive">Reopened</Badge>}
                        </p>
                        <p className="truncate text-sm text-muted-foreground">
                          {time(b.closedAt)} · {b.customerName ?? "Walk-in"} ·{" "}
                          {b.paymentMethods.map((m) => m.toUpperCase()).join(" + ") || "No payment"}
                        </p>
                      </div>
                      <Money
                        paise={b.totalPaise}
                        className={`shrink-0 text-lg font-bold ${b.status === "reversed" ? "line-through" : ""}`}
                      />
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-xs text-muted-foreground">
            Last updated {formatDateTime(new Date().toISOString(), settings?.timezone)}
          </p>
        </>
      )}
    </>
  );
}
