"use client";

import { formatPaise } from "@snooker/billing-engine";
import { useState } from "react";
import { shortDate, useDash, type CreditHistory, type Revenue } from "@/lib/dashboard";
import { Spinner } from "../ui/spinner";
import { ChartFrame, ColumnChart, DataTable, LineChart, Toggle } from "./charts";

type Gran = "day" | "month";
const GRAN = [
  { value: "day" as const, label: "Day" },
  { value: "month" as const, label: "Month" },
];

export function RevenueChart() {
  const [g, setG] = useState<Gran>("day");
  const { data } = useDash<Revenue>(`/dashboard/revenue?granularity=${g}`);
  const label = shortDate;
  return (
    <ChartFrame
      title="Revenue"
      subtitle={
        data
          ? `${formatPaise(data.totals.totalPaise)} in ${g === "day" ? "the last 30 days" : "the last 12 months"}${
              data.totals.changePercent === null
                ? ""
                : ` · ${Math.abs(data.totals.changePercent)}% ${data.totals.changePercent >= 0 ? "up" : "down"} on ${data.comparedWith}`
            }`
          : undefined
      }
      action={<Toggle label="Revenue by" value={g} options={GRAN} onChange={setG} />}
      chart={
        !data ? (
          <Spinner />
        ) : (
          <ColumnChart
            title="Revenue by table time, items and membership plans"
            series={[
              { key: "table", label: "Tables" },
              { key: "items", label: "Items" },
              { key: "membership", label: "Membership plans" },
            ]}
            lines={[
              {
                key: "previous",
                label: g === "day" ? "Previous 30 days" : "A year earlier",
                color: "var(--muted-foreground)",
                dashed: true,
              },
              ...(g === "day"
                ? [{ key: "avg", label: "7-day average", color: "var(--foreground)" }]
                : []),
            ]}
            points={data.points.map((p) => ({
              label: p.key,
              tick: label(p.key),
              values: {
                // Manual bill adjustments are shown inside table money; the table view lists them.
                table: Math.max(0, p.tablePaise + p.adjustmentPaise),
                items: p.itemPaise,
                membership: p.membershipPaise,
              },
              lines: { previous: p.previousTotalPaise, avg: p.movingAveragePaise },
            }))}
          />
        )
      }
      table={{
        head: ["Date", "Tables", "Items", "Plans", "Adjustments", "Total", "Previous"],
        rows: (data?.points ?? []).map((p) => [
          p.key,
          formatPaise(p.tablePaise),
          formatPaise(p.itemPaise),
          formatPaise(p.membershipPaise),
          formatPaise(p.adjustmentPaise),
          formatPaise(p.totalPaise),
          formatPaise(p.previousTotalPaise),
        ]),
      }}
    />
  );
}

export function WeekdayAndMix() {
  const wd = useDash<{ window: string; items: { name: string; averagePaise: number }[] }>(
    "/dashboard/revenue/weekday-pattern",
  );
  const mix = useDash<{
    items: { label: string; amountPaise: number; percent: number | null }[];
    settlements: { cashPaise: number; upiPaise: number };
    note: string;
  }>("/dashboard/payment-mix");
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <ChartFrame
        title="Average revenue by weekday"
        subtitle={wd.data?.window}
        chart={
          !wd.data ? (
            <Spinner />
          ) : (
            <ColumnChart
              title="Average revenue by weekday"
              series={[{ key: "v", label: "Average" }]}
              points={wd.data.items.map((i) => ({ label: i.name, values: { v: i.averagePaise } }))}
              height={150}
            />
          )
        }
        table={{
          head: ["Weekday", "Average"],
          rows: (wd.data?.items ?? []).map((i) => [i.name, formatPaise(i.averagePaise)]),
        }}
      />
      <section
        className="grid content-start gap-3 rounded-lg border bg-card p-4"
        aria-label="Payment mix"
      >
        <div>
          <h3 className="font-semibold">Payment mix, last 30 days</h3>
          <p className="text-xs text-muted-foreground">{mix.data?.note}</p>
        </div>
        {mix.data && (
          <>
            <div className="flex h-6 gap-0.5 overflow-hidden rounded">
              {mix.data.items.map((i, n) =>
                i.amountPaise ? (
                  <div
                    key={i.label}
                    title={`${i.label}: ${formatPaise(i.amountPaise)}`}
                    style={{ width: `${i.percent}%`, background: `var(--series-${n + 1})` }}
                  />
                ) : null,
              )}
            </div>
            <DataTable
              head={["Method", "Amount", "Share"]}
              rows={mix.data.items.map((i) => [
                i.label,
                formatPaise(i.amountPaise),
                i.percent === null ? "—" : `${i.percent}%`,
              ])}
            />
            <p className="text-xs text-muted-foreground">
              Of which credit settled: cash {formatPaise(mix.data.settlements.cashPaise)}, UPI{" "}
              {formatPaise(mix.data.settlements.upiPaise)}
            </p>
          </>
        )}
      </section>
    </div>
  );
}

export function CreditHistoryCharts() {
  const [g, setG] = useState<Gran>("day");
  const { data } = useDash<CreditHistory>(`/dashboard/credit/history?granularity=${g}`);
  const pts = data?.points ?? [];
  const toggle = <Toggle label="Credit by" value={g} options={GRAN} onChange={setG} />;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <ChartFrame
        title="Outstanding credit"
        subtitle="What customers owed at the end of each period"
        action={toggle}
        chart={
          !data ? (
            <Spinner />
          ) : (
            <LineChart
              title="Outstanding credit over time"
              points={pts.map((p) => ({
                label: p.key,
                tick: shortDate(p.key),
                value: p.outstandingPaise,
              }))}
            />
          )
        }
        table={{
          head: ["Period", "Outstanding"],
          rows: pts.map((p) => [p.key, formatPaise(p.outstandingPaise)]),
        }}
      />
      <ChartFrame
        title="Given and collected"
        subtitle="Credit given (after reopened bills) against money collected"
        chart={
          !data ? (
            <Spinner />
          ) : (
            <ColumnChart
              title="Credit given and collected"
              series={[{ key: "given", label: "Given" }]}
              lines={[{ key: "collected", label: "Collected", color: "var(--series-2)" }]}
              points={pts.map((p) => ({
                label: p.key,
                tick: shortDate(p.key),
                values: { given: p.givenPaise - p.cancelledPaise },
                lines: { collected: p.collectedPaise },
              }))}
            />
          )
        }
        table={{
          head: ["Period", "Given", "Collected", "Written off", "Collection rate"],
          rows: pts.map((p) => [
            p.key,
            formatPaise(p.givenPaise - p.cancelledPaise),
            formatPaise(p.collectedPaise),
            formatPaise(p.writtenOffPaise),
            p.collectionRatePercent === null ? "—" : `${p.collectionRatePercent}%`,
          ]),
        }}
      />
    </div>
  );
}
