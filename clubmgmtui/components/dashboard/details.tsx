"use client";

import { formatPaise } from "@snooker/billing-engine";
import { ChevronDown } from "lucide-react";
import { hoursText, useDash } from "@/lib/dashboard";
import { Spinner } from "../ui/spinner";
import { ChartFrame, ColumnChart, DataTable, HeatMap } from "./charts";

/** A folded section: its queries run only once it is opened. */
export function Fold({
  id,
  title,
  open,
  onToggle,
  children,
}: {
  id: string;
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-20 rounded-lg border bg-card">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 p-4 text-left font-semibold"
        aria-expanded={open}
        onClick={onToggle}
      >
        {title}
        <ChevronDown
          className={`size-4 transition-transform ${open ? "rotate-180" : ""}`}
          aria-hidden
        />
      </button>
      {open && <div className="grid gap-4 border-t p-4">{children}</div>}
    </section>
  );
}

const pctText = (p: number | null | undefined) => (p === null || p === undefined ? "—" : `${p}%`);
const money = (p: number | null | undefined) =>
  p === null || p === undefined ? "—" : formatPaise(p);

interface Utilisation {
  from: string;
  to: string;
  openingHoursNote: string;
  percent: number | null;
  byTable: { name: string; tableTypeName: string; seconds: number; percent: number | null }[];
  byType: { name: string; tables: number; seconds: number; percent: number | null }[];
}
interface Peak {
  rows: { name: string; hours: { hour: number; minutes: number; percent: number | null }[] }[];
}
interface Yield {
  note: string;
  byType: { name: string; tablePaise: number; seconds: number; perHourPaise: number | null }[];
  byWeekday: { name: string; tablePaise: number; seconds: number; perHourPaise: number | null }[];
}
interface SessionsSummary {
  sessions: number;
  averageMinutes: number | null;
  averageBillPaise: number | null;
  weeks: { weekFrom: string; sessions: number; averageMinutes: number; averageBillPaise: number }[];
}

export function UtilisationSection() {
  const u = useDash<Utilisation>("/dashboard/utilisation");
  const p = useDash<Peak>("/dashboard/peak-hours");
  const y = useDash<Yield>("/dashboard/yield");
  const s = useDash<SessionsSummary>("/dashboard/sessions-summary");
  return (
    <>
      {!u.data ? (
        <Spinner />
      ) : (
        <ChartFrame
          title={`Table use, last 4 weeks: ${pctText(u.data.percent)}`}
          subtitle={u.data.openingHoursNote}
          chart={
            <ColumnChart
              title="Hours run per table"
              series={[{ key: "h", label: "Hours run" }]}
              format={(v) => `${Math.round(v * 10) / 10} h`}
              axis={(v) => `${Math.round(v * 10) / 10} h`}
              height={150}
              minScale={1}
              points={u.data.byTable.map((t) => ({
                label: t.name,
                values: { h: t.seconds / 3600 },
              }))}
            />
          }
          table={{
            head: ["Table", "Type", "Hours run", "Used"],
            rows: [
              ...u.data.byTable.map((t) => [
                t.name,
                t.tableTypeName,
                hoursText(t.seconds),
                pctText(t.percent),
              ]),
              ...u.data.byType.map((t) => [
                `All ${t.name} (${t.tables})`,
                "",
                hoursText(t.seconds),
                pctText(t.percent),
              ]),
            ],
          }}
        />
      )}
      <ChartFrame
        title="Busy and quiet hours, last 4 weeks"
        chart={p.data ? <HeatMap rows={p.data.rows} /> : <Spinner />}
        table={{
          head: ["Weekday", ...Array.from({ length: 24 }, (_, h) => `${h}`)],
          rows: (p.data?.rows ?? []).map((r) => [r.name, ...r.hours.map((h) => h.minutes)]),
        }}
      />
      {y.data && (
        <div className="grid gap-2">
          <h3 className="font-semibold">Revenue per hour run</h3>
          <p className="text-xs text-muted-foreground">{y.data.note}</p>
          <DataTable
            head={["", "Table money", "Hours run", "Per hour"]}
            rows={[
              ...y.data.byType.map((t) => [
                t.name,
                formatPaise(t.tablePaise),
                hoursText(t.seconds),
                money(t.perHourPaise),
              ]),
              ...y.data.byWeekday.map((t) => [
                t.name,
                formatPaise(t.tablePaise),
                hoursText(t.seconds),
                money(t.perHourPaise),
              ]),
            ]}
          />
        </div>
      )}
      {s.data && (
        <div className="grid gap-2">
          <h3 className="font-semibold">Sessions, last 8 weeks</h3>
          <p className="text-sm">
            {s.data.sessions} sessions · average {s.data.averageMinutes ?? "—"} min · average bill{" "}
            {money(s.data.averageBillPaise)}
          </p>
          <DataTable
            head={["Week from", "Sessions", "Avg minutes", "Avg bill"]}
            rows={s.data.weeks.map((w) => [
              w.weekFrom,
              w.sessions,
              w.averageMinutes,
              formatPaise(w.averageBillPaise),
            ])}
          />
        </div>
      )}
    </>
  );
}

interface Items {
  totals: { revenuePaise: number; profitPaise: number };
  items: {
    name: string;
    quantity: number;
    revenuePaise: number;
    costPaise: number | null;
    profitPaise: number | null;
    marginPercent: number | null;
  }[];
}
interface Stock {
  window: string;
  items: {
    name: string;
    stock: number;
    perDay: number;
    daysLeft: number | null;
    lastSaleDate: string | null;
    runningOut: boolean;
    dead: boolean;
  }[];
}

export function ItemsSection() {
  const i = useDash<Items>("/dashboard/items");
  const s = useDash<Stock>("/dashboard/stock-outlook");
  return (
    <>
      {i.data && (
        <div className="grid gap-2">
          <h3 className="font-semibold">Items, last 30 days</h3>
          <p className="text-sm">
            Sales {formatPaise(i.data.totals.revenuePaise)} · profit{" "}
            {formatPaise(i.data.totals.profitPaise)}
          </p>
          <DataTable
            head={["Product", "Qty", "Sales", "Cost", "Profit", "Margin"]}
            rows={i.data.items.map((x) => [
              x.name,
              x.quantity,
              formatPaise(x.revenuePaise),
              money(x.costPaise),
              money(x.profitPaise),
              pctText(x.marginPercent),
            ])}
          />
        </div>
      )}
      {s.data && (
        <div className="grid gap-2">
          <h3 className="font-semibold">Stock outlook</h3>
          <p className="text-xs text-muted-foreground">Days left at the {s.data.window}.</p>
          <DataTable
            head={["Product", "In stock", "Per day", "Days left", "Last sold", "Note"]}
            rows={s.data.items.map((x) => [
              x.name,
              x.stock,
              x.perDay,
              x.daysLeft ?? "—",
              x.lastSaleDate ?? "never",
              x.runningOut ? "Running out" : x.dead ? "No sale lately" : "",
            ])}
          />
        </div>
      )}
    </>
  );
}

interface CustomersReport {
  topBySpend: { name: string; totalPaise: number; visits: number }[];
  topByHours: { name: string; seconds: number }[];
  newCustomers: number;
  returningCustomers: number;
  notSeen30Days: {
    name: string;
    phone: string | null;
    lastVisitDate: string;
    duePaise: number;
    membershipMinutes: number;
  }[];
}

export function CustomersSection() {
  const { data } = useDash<CustomersReport>("/dashboard/customers?days=30");
  if (!data) return <Spinner />;
  return (
    <>
      <p className="text-sm">
        Last 30 days: {data.newCustomers} new, {data.returningCustomers} returning customers
      </p>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="grid gap-2">
          <h3 className="font-semibold">Top by spend</h3>
          <DataTable
            head={["Customer", "Spent", "Visits"]}
            rows={data.topBySpend.map((c) => [c.name, formatPaise(c.totalPaise), c.visits])}
          />
        </div>
        <div className="grid gap-2">
          <h3 className="font-semibold">Top by hours</h3>
          <DataTable
            head={["Customer", "Hours"]}
            rows={data.topByHours.map((c) => [c.name, hoursText(c.seconds)])}
          />
        </div>
      </div>
      <div className="grid gap-2">
        <h3 className="font-semibold">Not seen for 30 days</h3>
        <DataTable
          head={["Customer", "Last visit", "Owes", "Minutes left"]}
          rows={data.notSeen30Days.map((c) => [
            c.name,
            c.lastVisitDate,
            formatPaise(c.duePaise),
            c.membershipMinutes,
          ])}
        />
      </div>
    </>
  );
}

interface Memberships {
  salesByPlan: { name: string; sold: number; amountPaise: number; minutes: number }[];
  minutesHeld: number;
  members: number;
  expiringDays: number;
  expiring: { name: string; minutes: number; expiresAt: string }[];
  membershipSharePercent: number | null;
}
interface Discounts {
  given: { name: string; amountPaise: number; discountedMinutes: number; bills: number }[];
  windows: {
    name: string;
    minutesPerWeek: number;
    previousMinutesPerWeek: number;
    changePercent: number | null;
  }[];
  comparedWith: string;
}
interface Rounding {
  note: string;
  byType: {
    name: string;
    playedMinutes: number;
    billedMinutes: number;
    extraMinutes: number;
    extraPaise: number;
  }[];
  totals: { extraMinutes: number; extraPaise: number };
}

export function OffersSection() {
  const m = useDash<Memberships>("/dashboard/memberships");
  const d = useDash<Discounts>("/dashboard/discounts");
  const r = useDash<Rounding>("/dashboard/rounding");
  return (
    <>
      {m.data && (
        <div className="grid gap-2">
          <h3 className="font-semibold">Membership, last 30 days</h3>
          <p className="text-sm">
            {m.data.minutesHeld} unused minutes held by {m.data.members} members · members played{" "}
            {pctText(m.data.membershipSharePercent)} of table minutes with membership
          </p>
          <DataTable
            head={["Plan", "Sold", "Amount", "Minutes"]}
            rows={m.data.salesByPlan.map((p) => [
              p.name,
              p.sold,
              formatPaise(p.amountPaise),
              p.minutes,
            ])}
          />
          {m.data.expiring.length > 0 && (
            <DataTable
              head={[`Expiring in ${m.data.expiringDays} days`, "Minutes", "Expires"]}
              rows={m.data.expiring.map((e) => [e.name, e.minutes, e.expiresAt.slice(0, 10)])}
            />
          )}
        </div>
      )}
      {d.data && (
        <div className="grid gap-2">
          <h3 className="font-semibold">Discounts, last 4 weeks</h3>
          <DataTable
            head={["Offer", "Given", "Minutes", "Bills"]}
            rows={d.data.given.map((g) => [
              g.name,
              formatPaise(g.amountPaise),
              g.discountedMinutes,
              g.bills,
            ])}
          />
          <p className="text-xs text-muted-foreground">
            Minutes played inside each offer&apos;s hours, per week, against {d.data.comparedWith}:
          </p>
          <DataTable
            head={["Offer", "Now / week", "Before / week", "Change"]}
            rows={d.data.windows.map((w) => [
              w.name,
              w.minutesPerWeek,
              w.previousMinutesPerWeek,
              pctText(w.changePercent),
            ])}
          />
        </div>
      )}
      {r.data && (
        <div className="grid gap-2">
          <h3 className="font-semibold">Rounding, last 4 weeks</h3>
          <p className="text-xs text-muted-foreground">{r.data.note}</p>
          <p className="text-sm">
            {r.data.totals.extraMinutes} extra minutes billed, worth{" "}
            {formatPaise(r.data.totals.extraPaise)}
          </p>
          <DataTable
            head={["Type", "Played", "Billed", "Extra", "Money"]}
            rows={r.data.byType.map((t) => [
              t.name,
              t.playedMinutes,
              t.billedMinutes,
              t.extraMinutes,
              formatPaise(t.extraPaise),
            ])}
          />
        </div>
      )}
    </>
  );
}

interface Watchlist {
  window: string;
  items: {
    key: string;
    label: string;
    thisWeek: number;
    weeklyAverage: number;
    byUser: { name: string; thisWeek: number; weeklyAverage: number }[];
  }[];
  cashDifferences: { date: string; differencePaise: number }[];
}

export function WatchlistSection() {
  const { data } = useDash<Watchlist>("/dashboard/watchlist");
  if (!data) return <Spinner />;
  return (
    <>
      <p className="text-xs text-muted-foreground">
        Counts for {data.window}. Patterns to look into, not accusations: every change is logged.
      </p>
      <DataTable
        head={["", "This week", "Usual week"]}
        rows={data.items.flatMap((i) => [
          [i.label, i.thisWeek, i.weeklyAverage],
          ...i.byUser.map((u) => [`   ${u.name}`, u.thisWeek, u.weeklyAverage]),
        ])}
      />
      {data.cashDifferences.length > 0 && (
        <DataTable
          head={["Day-end cash difference", "Amount"]}
          rows={data.cashDifferences.map((c) => [
            c.date,
            `${formatPaise(Math.abs(c.differencePaise))} ${c.differencePaise < 0 ? "short" : "over"}`,
          ])}
        />
      )}
    </>
  );
}
