"use client";

import { formatPaise } from "@snooker/billing-engine";
import { AlarmClock, CalendarCheck, TrendingDown, TrendingUp } from "lucide-react";
import Link from "next/link";
import { changeText, hoursText, useDash, type Today } from "@/lib/dashboard";
import { formatHoursMinutes, useServerNow } from "@/lib/server-time";
import { Card } from "../ui/card";
import { Spinner } from "../ui/spinner";

function Tile({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={`grid content-start gap-1 p-4 ${className ?? ""}`}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      {children}
    </Card>
  );
}

function Change({ p }: { p: number | null }) {
  const t = changeText(p);
  if (!t) return <p className="text-xs text-muted-foreground">No usual day to compare yet</p>;
  const Icon = (p ?? 0) >= 0 ? TrendingUp : TrendingDown;
  return (
    <p className="flex items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3.5" aria-hidden /> {t}
    </p>
  );
}

/** Live tiles. Refreshes every 30 seconds; the hours and table timers tick every second in between. */
export function TodayStrip() {
  const { data } = useDash<Today>("/dashboard/today", { refetchMs: 30_000 });
  const now = useServerNow(data?.serverNow);
  if (!data) return <Spinner />;
  const since = Math.max(0, (now - Date.parse(data.serverNow)) / 1000);
  const ticking = data.running.sessions.filter((s) => s.status === "open").length;
  const liveSeconds = data.hours.seconds + ticking * since;

  return (
    <div className="grid gap-3">
      {(data.reminders.unclosedDay || data.reminders.followupsDue > 0) && (
        <div className="flex flex-wrap gap-2">
          {data.reminders.unclosedDay && (
            <Link
              href={`/day-closing/?date=${data.reminders.unclosedDay}`}
              className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
            >
              <CalendarCheck className="size-4" aria-hidden /> {data.reminders.unclosedDay} is not
              closed yet. Close the day
            </Link>
          )}
          {data.reminders.followupsDue > 0 && (
            <a
              href="#credit"
              className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
            >
              <AlarmClock className="size-4" aria-hidden /> {data.reminders.followupsDue} credit
              follow-up
              {data.reminders.followupsDue === 1 ? "" : "s"} due
            </a>
          )}
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Hours run today" className="sm:col-span-2 lg:col-span-1">
          <p className="text-4xl font-bold tabular-nums" data-testid="hours-run">
            {hoursText(liveSeconds)}
          </p>
          <Change p={data.comparison.hoursChangePercent} />
          <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
            {data.hours.byType.map((t) => (
              <li key={t.tableTypeId} className="flex justify-between">
                <span>{t.name}</span>
                <span className="tabular-nums">{hoursText(t.seconds)}</span>
              </li>
            ))}
            {data.hours.byTable.map((t) => (
              <li key={t.tableId} className="flex justify-between pl-2">
                <span>{t.name}</span>
                <span className="tabular-nums">{hoursText(t.seconds)}</span>
              </li>
            ))}
          </ul>
        </Tile>
        <Tile label="Running now">
          <p className="text-2xl font-bold">
            {data.running.count} of {data.running.ofTables} tables
          </p>
          <ul className="grid gap-1 text-sm">
            {data.running.sessions.map((s) => (
              <li key={s.sessionId} className="flex justify-between gap-2">
                <span className="truncate">
                  {s.status === "held" ? s.customerName : `${s.tableName} · ${s.customerName}`}
                </span>
                <span className="tabular-nums text-muted-foreground">
                  {s.status === "held"
                    ? "stopped, pays later"
                    : s.status === "paused"
                      ? "paused"
                      : formatHoursMinutes(s.playedSeconds + since)}
                </span>
              </li>
            ))}
          </ul>
        </Tile>
        <Tile label="Earned today (closed bills)">
          <p className="text-2xl font-bold tabular-nums" data-testid="earned-today">
            {formatPaise(data.earned.totalPaise)}
          </p>
          <Change p={data.comparison.earnedChangePercent} />
          <p className="text-xs text-muted-foreground">
            Tables {formatPaise(data.earned.tablePaise)} · Items{" "}
            {formatPaise(data.earned.itemPaise)}
            {data.earned.membershipPaise
              ? ` · Plans ${formatPaise(data.earned.membershipPaise)}`
              : ""}
          </p>
          <p className="text-xs">
            Running now (estimate): {formatPaise(data.earned.runningEstimatePaise)}
          </p>
        </Tile>
        <Tile label="Received today">
          <p className="text-2xl font-bold tabular-nums">{formatPaise(data.received.totalPaise)}</p>
          <p className="text-xs text-muted-foreground">
            Cash {formatPaise(data.received.cashPaise)} · UPI {formatPaise(data.received.upiPaise)}
          </p>
          <p className="mt-2 text-xs font-medium text-muted-foreground">Credit today</p>
          <p className="text-sm">
            Given {formatPaise(data.credit.givenPaise)} · Collected{" "}
            {formatPaise(data.credit.collectedPaise)}
          </p>
          <p className="text-xs text-muted-foreground">
            Net {data.credit.netPaise >= 0 ? "+" : "−"}
            {formatPaise(Math.abs(data.credit.netPaise))}
          </p>
        </Tile>
      </div>
      <p className="text-xs text-muted-foreground">
        Business day {data.businessDate}. Compared with {data.comparison.window}.
      </p>
    </div>
  );
}
