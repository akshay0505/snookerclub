import { sql } from "drizzle-orm";
import type { Db, Executor } from "../../db/client.js";
import { estimate, loadSession } from "../sessions/billing-input.js";
import { sessionsRepo } from "../sessions/sessions.repo.js";
import { previousDayUnclosed } from "./closing.js";
import { followupsDueCount } from "./credit.js";
import { num, pct, rangeOf, rows, type DashCtx } from "./context.js";
import {
  addDays,
  addMonths,
  dateList,
  dayRange,
  dayStart,
  daysBetween,
  tzOffsetMs,
  weekdayOf,
} from "./days.js";
import {
  creditByDay,
  emptyCredit,
  emptyRevenue,
  outstandingByDay,
  receivedByDay,
  revenueByDay,
  type RevenueDay,
} from "./money.js";
import {
  hoursByDay,
  segmentsBetween,
  splitByBusinessDay,
  splitByLocalHour,
  totalSeconds,
} from "./play.js";

export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const change = (now: number, usual: number) =>
  usual > 0 ? Math.round(((now - usual) / usual) * 1000) / 10 : null;

/** Played seconds and earned paise on a business day, up to `elapsedMs` after it began. */
async function dayUpTo(db: Executor, ctx: DashCtx, date: string, elapsedMs: number) {
  const start = dayStart(date, ctx.clock);
  const until = new Date(start.getTime() + elapsedMs);
  const segs = await segmentsBetween(db, start, until, until);
  const rev = (await revenueByDay(db, date, date, until)).get(date);
  const credit = await rows<{ given: string }>(
    db,
    sql`select coalesce(sum(l.delta_paise), 0) as given
        from credit_ledger l join bills b on b.id = l.bill_id
        where l.entry_type = 'charge' and l.business_date = ${date} and b.closed_at <= ${until.toISOString()}`,
  );
  return {
    date,
    seconds: totalSeconds(segs),
    earnedPaise: rev?.totalPaise ?? 0,
    bills: rev?.bills ?? 0,
    creditGivenPaise: num(credit[0]?.given),
  };
}

/** The same weekday in each of the last four weeks, at the same time of day. */
export async function typicalDay(db: Executor, ctx: DashCtx) {
  const { start } = dayRange(ctx.today, ctx.clock);
  const elapsed = Math.max(0, ctx.now.getTime() - start.getTime());
  const days = [];
  for (let k = 1; k <= 4; k++)
    days.push(await dayUpTo(db, ctx, addDays(ctx.today, -7 * k), elapsed));
  // Days the club had no activity at all (for example before it started using the app) are left out.
  const used = days.filter((d) => d.seconds > 0 || d.bills > 0);
  return {
    days: used.map((d) => d.date),
    seconds: Math.round(avg(used.map((d) => d.seconds))),
    earnedPaise: Math.round(avg(used.map((d) => d.earnedPaise))),
    creditGivenPaise: Math.round(avg(used.map((d) => d.creditGivenPaise))),
  };
}

export function createAnalytics(deps: { db: Db }) {
  const { db } = deps;

  async function today(ctx: DashCtx) {
    const { start, end } = dayRange(ctx.today, ctx.clock);
    const segs = await segmentsBetween(db, start, end, ctx.now);
    const h = hoursByDay(segs, ctx.clock);

    // Stopped-for-later games are listed too: their money is still to come in.
    const live = await sessionsRepo.listByStatus(db, ["open", "paused", "held"]);
    const running = [];
    let runningEstimate = 0;
    for (const s of live) {
      const l = await loadSession(db, s, ctx.now);
      const played = l.segments.reduce(
        (sum, g) =>
          sum +
          ((g.endedAt ? new Date(g.endedAt).getTime() : ctx.now.getTime()) -
            new Date(g.startedAt).getTime()),
        0,
      );
      const est = estimate(l, ctx.now).totalPaise;
      runningEstimate += est;
      running.push({
        sessionId: s.id,
        tableId: s.tableId,
        tableName: l.table?.name ?? "",
        customerName: l.customerName,
        status: s.status,
        startedAt: s.startedAt.toISOString(),
        playedSeconds: Math.round(played / 1000),
        estimatePaise: est,
      });
    }
    const tables = await rows<{ n: string }>(
      db,
      sql`select count(*) as n from snooker_tables where is_active`,
    );

    const rev =
      (await revenueByDay(db, ctx.today, ctx.today)).get(ctx.today) ?? emptyRevenue(ctx.today);
    const rec = (await receivedByDay(db, ctx.today, ctx.today)).get(ctx.today);
    const credit =
      (await creditByDay(db, ctx.today, ctx.today)).get(ctx.today) ?? emptyCredit(ctx.today);
    const typical = await typicalDay(db, ctx);
    const seconds = totalSeconds(segs);
    const given = credit.givenPaise - credit.cancelledPaise;
    return {
      serverNow: ctx.now.toISOString(),
      businessDate: ctx.today,
      dayStartedAt: start.toISOString(),
      hours: {
        seconds,
        byTable: h.byTable.sort((a, b) => a.name.localeCompare(b.name)),
        byType: h.byType.sort((a, b) => a.name.localeCompare(b.name)),
      },
      running: {
        count: running.filter((r) => r.status !== "held").length,
        ofTables: num(tables[0]?.n),
        sessions: running,
      },
      earned: {
        totalPaise: rev.totalPaise,
        tablePaise: rev.tablePaise,
        itemPaise: rev.itemPaise,
        membershipPaise: rev.membershipPaise,
        adjustmentPaise: rev.adjustmentPaise,
        bills: rev.bills,
        runningEstimatePaise: runningEstimate,
      },
      received: {
        cashPaise: rec?.cashPaise ?? 0,
        upiPaise: rec?.upiPaise ?? 0,
        totalPaise: (rec?.cashPaise ?? 0) + (rec?.upiPaise ?? 0),
      },
      credit: {
        givenPaise: given,
        collectedPaise: credit.collectedPaise,
        netPaise: given - credit.collectedPaise,
      },
      comparison: {
        window: "the same weekday in the last 4 weeks, at this time of day",
        basedOn: typical.days,
        usualSeconds: typical.seconds,
        usualEarnedPaise: typical.earnedPaise,
        hoursChangePercent: typical.days.length ? change(seconds, typical.seconds) : null,
        earnedChangePercent: typical.days.length
          ? change(rev.totalPaise, typical.earnedPaise)
          : null,
      },
      reminders: {
        unclosedDay: await previousDayUnclosed(db, ctx),
        followupsDue: await followupsDueCount(db, ctx.today),
      },
    };
  }

  async function revenue(
    ctx: DashCtx,
    q: { granularity: "day" | "month"; from?: string; to?: string },
  ) {
    const add = (a: RevenueDay, b: RevenueDay) => {
      a.tablePaise += b.tablePaise;
      a.itemPaise += b.itemPaise;
      a.membershipPaise += b.membershipPaise;
      a.adjustmentPaise += b.adjustmentPaise;
      a.totalPaise += b.totalPaise;
      a.bills += b.bills;
    };
    if (q.granularity === "day") {
      const { from, to } = rangeOf(ctx, q, 30, 120);
      const n = daysBetween(from, to) + 1;
      const prevFrom = addDays(from, -n);
      const all = await revenueByDay(db, addDays(prevFrom, -6), to);
      const get = (d: string) => all.get(d) ?? emptyRevenue(d);
      const points = dateList(from, to).map((date, i) => {
        const week = dateList(addDays(date, -6), date).map((d) => get(d).totalPaise);
        return {
          key: date,
          ...get(date),
          previousTotalPaise: get(addDays(prevFrom, i)).totalPaise,
          movingAveragePaise: Math.round(avg(week)),
        };
      });
      const prevTotal = dateList(prevFrom, addDays(from, -1)).reduce(
        (s, d) => s + get(d).totalPaise,
        0,
      );
      return summarise("day", from, to, points, prevTotal, `previous ${n} days`);
    }
    // Month: the last 12 months by default; compared with the same months a year earlier.
    const toMonth = (q.to ?? ctx.today).slice(0, 7);
    const fromMonth = q.from?.slice(0, 7) ?? addMonths(toMonth, -11);
    const months: string[] = [];
    for (let m = fromMonth; m <= toMonth && months.length < 36; m = addMonths(m, 1)) months.push(m);
    const lastDay = (m: string) => addDays(`${addMonths(m, 1)}-01`, -1);
    const from = `${months[0]}-01`;
    const to = lastDay(months.at(-1)!) > ctx.today ? ctx.today : lastDay(months.at(-1)!);
    const prevFrom = `${addMonths(months[0]!, -12)}-01`;
    const all = await revenueByDay(db, prevFrom, to);
    const byMonth = new Map<string, RevenueDay>();
    for (const d of all.values()) {
      const m = d.date.slice(0, 7);
      const acc = byMonth.get(m) ?? emptyRevenue(m);
      add(acc, d);
      byMonth.set(m, acc);
    }
    const get = (m: string) => byMonth.get(m) ?? emptyRevenue(m);
    const points = months.map((m) => {
      const r = get(m);
      return {
        key: m,
        ...r,
        date: m,
        previousTotalPaise: get(addMonths(m, -12)).totalPaise,
        movingAveragePaise: null,
      };
    });
    const prevTotal = months.reduce((s, m) => s + get(addMonths(m, -12)).totalPaise, 0);
    return summarise("month", from, to, points, prevTotal, "the same months a year earlier");
  }

  function summarise<P extends RevenueDay>(
    granularity: "day" | "month",
    from: string,
    to: string,
    points: P[],
    previousTotal: number,
    comparedWith: string,
  ) {
    const total = points.reduce((s, p) => s + p.totalPaise, 0);
    return {
      granularity,
      from,
      to,
      comparedWith,
      points,
      totals: {
        tablePaise: points.reduce((s, p) => s + p.tablePaise, 0),
        itemPaise: points.reduce((s, p) => s + p.itemPaise, 0),
        membershipPaise: points.reduce((s, p) => s + p.membershipPaise, 0),
        adjustmentPaise: points.reduce((s, p) => s + p.adjustmentPaise, 0),
        totalPaise: total,
        bills: points.reduce((s, p) => s + p.bills, 0),
        previousTotalPaise: previousTotal,
        changePercent: change(total, previousTotal),
      },
    };
  }

  async function weekdayPattern(ctx: DashCtx) {
    const to = addDays(ctx.today, -1);
    const from = addDays(to, -55);
    const all = await revenueByDay(db, from, to);
    const sums = WEEKDAYS.map(() => 0);
    for (const d of all.values()) sums[weekdayOf(d.date)]! += d.totalPaise;
    return {
      window: "the last 8 weeks (today not included)",
      from,
      to,
      items: WEEKDAYS.map((name, i) => ({
        weekday: i,
        name,
        averagePaise: Math.round(sums[i]! / 8),
      })),
    };
  }

  async function paymentMix(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 30);
    const r = [...(await receivedByDay(db, from, to)).values()];
    const s = (
      k: "cashPaise" | "upiPaise" | "creditPaise" | "settlementCashPaise" | "settlementUpiPaise",
    ) => r.reduce((t, d) => t + d[k], 0);
    const cash = s("cashPaise");
    const upi = s("upiPaise");
    const credit = s("creditPaise");
    const all = cash + upi + credit;
    return {
      from,
      to,
      items: [
        { method: "cash", label: "Cash", amountPaise: cash, percent: pct(cash, all) },
        { method: "upi", label: "UPI", amountPaise: upi, percent: pct(upi, all) },
        {
          method: "credit",
          label: "Credit (pay later)",
          amountPaise: credit,
          percent: pct(credit, all),
        },
      ],
      settlements: { cashPaise: s("settlementCashPaise"), upiPaise: s("settlementUpiPaise") },
      note: "Cash and UPI include credit settled on these days. Credit is sold on credit, not received",
    };
  }

  async function creditHistory(
    ctx: DashCtx,
    q: { granularity: "day" | "month"; from?: string; to?: string },
  ) {
    const monthly = q.granularity === "month";
    const { from, to } = monthly
      ? { from: q.from ?? `${addMonths(ctx.today.slice(0, 7), -11)}-01`, to: q.to ?? ctx.today }
      : rangeOf(ctx, q, 30, 120);
    if (daysBetween(from, to) > 1100 || from > to)
      return { granularity: q.granularity, from, to, points: [] };
    const days = dateList(from, to);
    const moves = await creditByDay(db, from, to);
    const outstanding = await outstandingByDay(db, days);
    const keyOf = (d: string) => (monthly ? d.slice(0, 7) : d);
    const pts = new Map<string, ReturnType<typeof emptyCredit> & { outstandingPaise: number }>();
    for (const d of days) {
      const k = keyOf(d);
      const acc = pts.get(k) ?? { ...emptyCredit(k), outstandingPaise: 0 };
      const m = moves.get(d);
      if (m) {
        acc.givenPaise += m.givenPaise;
        acc.cancelledPaise += m.cancelledPaise;
        acc.collectedPaise += m.collectedPaise;
        acc.writtenOffPaise += m.writtenOffPaise;
        acc.adjustedPaise += m.adjustedPaise;
        acc.openingPaise += m.openingPaise;
        acc.netPaise += m.netPaise;
      }
      acc.outstandingPaise = outstanding.get(d) ?? 0; // end of the last day in the period
      pts.set(k, acc);
    }
    const points = [...pts.values()].map((p) => ({
      key: p.date,
      ...p,
      collectionRatePercent: pct(p.collectedPaise, p.givenPaise - p.cancelledPaise),
    }));
    return { granularity: q.granularity, from, to, points };
  }

  async function playIn(ctx: DashCtx, from: string, to: string) {
    const start = dayStart(from, ctx.clock);
    const end = dayStart(addDays(to, 1), ctx.clock);
    return segmentsBetween(db, start, end, ctx.now);
  }

  async function utilisation(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 28);
    const segs = await playIn(ctx, from, to);
    const h = hoursByDay(segs, ctx.clock);
    const days = daysBetween(from, to) + 1;
    const perDay = ctx.openingHours?.hoursPerDay ?? 24;
    const tables = await rows<{ id: string; name: string; type_id: string; type_name: string }>(
      db,
      sql`select t.id, t.name, tt.id as type_id, tt.name as type_name
          from snooker_tables t join table_types tt on tt.id = t.table_type_id
          where t.is_active order by t.name`,
    );
    const availableSec = days * perDay * 3600;
    const byTable = tables.map((t) => {
      const s = h.byTable.find((x) => x.tableId === t.id)?.seconds ?? 0;
      return {
        tableId: t.id,
        name: t.name,
        tableTypeName: t.type_name,
        seconds: s,
        availableSeconds: availableSec,
        percent: pct(s, availableSec),
      };
    });
    const types = new Map<string, { name: string; seconds: number; tables: number }>();
    for (const t of tables) {
      const x = types.get(t.type_id) ?? { name: t.type_name, seconds: 0, tables: 0 };
      x.tables++;
      types.set(t.type_id, x);
    }
    for (const t of h.byType) {
      const x = types.get(t.tableTypeId);
      if (x) x.seconds += t.seconds;
    }
    const byType = [...types.entries()].map(([id, x]) => ({
      tableTypeId: id,
      name: x.name,
      tables: x.tables,
      seconds: x.seconds,
      availableSeconds: availableSec * x.tables,
      percent: pct(x.seconds, availableSec * x.tables),
    }));
    const total = byTable.reduce((s, t) => s + t.seconds, 0);
    return {
      from,
      to,
      openingHours: ctx.openingHours,
      openingHoursNote: ctx.openingHours
        ? `Open ${ctx.openingHours.opening} to ${ctx.openingHours.closing} (${ctx.openingHours.hoursPerDay} hours a day)`
        : "Opening hours are not set, so 24 hours a day is used. Set them in Settings",
      totalSeconds: total,
      percent: pct(total, availableSec * tables.length),
      byTable,
      byType,
    };
  }

  async function peakHours(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 28);
    const segs = await playIn(ctx, from, to);
    const minutes = WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0));
    for (const s of segs)
      for (const p of splitByLocalHour(s.start, s.end, ctx.clock.timeZone))
        minutes[p.weekday]![p.hour]! += p.seconds / 60;
    // How many of each weekday the range holds (calendar dates, close enough for a heat map).
    const occurrences = WEEKDAYS.map(() => 0);
    for (const d of dateList(from, to)) occurrences[weekdayOf(d)]!++;
    const [t] = await rows<{ n: string }>(
      db,
      sql`select count(*) as n from snooker_tables where is_active`,
    );
    const tables = num(t?.n);
    return {
      from,
      to,
      tables,
      rows: WEEKDAYS.map((name, w) => ({
        weekday: w,
        name,
        days: occurrences[w]!,
        hours: minutes[w]!.map((m, hour) => ({
          hour,
          minutes: Math.round(m),
          percent: pct(m, tables * 60 * occurrences[w]!),
        })),
      })),
    };
  }

  /** Table revenue per hour run, by table type and by weekday. Discounts are shared out over a bill's table lines. */
  async function yieldReport(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 28);
    const lines = await rows<{
      bill_id: string;
      date: string;
      line_type: string;
      amount_paise: number;
      type_name: string | null;
    }>(
      db,
      sql`select b.id as bill_id, b.business_date::text as date, l.line_type, l.amount_paise,
            l.meta->>'tableTypeName' as type_name
          from bills b join bill_lines l on l.bill_id = b.id
          where b.status = 'paid' and b.business_date between ${from} and ${to}
            and l.line_type in ('table', 'discount')`,
    );
    const bills = new Map<
      string,
      { date: string; table: { type: string; amount: number }[]; discount: number }
    >();
    for (const l of lines) {
      const b = bills.get(l.bill_id) ?? { date: l.date, table: [], discount: 0 };
      if (l.line_type === "table")
        b.table.push({ type: l.type_name ?? "Unknown", amount: num(l.amount_paise) });
      else b.discount += num(l.amount_paise);
      bills.set(l.bill_id, b);
    }
    const revByType = new Map<string, number>();
    const revByWeekday = WEEKDAYS.map(() => 0);
    for (const b of bills.values()) {
      const sum = b.table.reduce((s, t) => s + t.amount, 0);
      for (const t of b.table) {
        const net = t.amount + (sum > 0 ? (b.discount * t.amount) / sum : 0);
        revByType.set(t.type, (revByType.get(t.type) ?? 0) + net);
      }
      revByWeekday[weekdayOf(b.date)]! += sum + b.discount;
    }
    const segs = await playIn(ctx, from, to);
    const secByType = new Map<string, number>();
    const secByWeekday = WEEKDAYS.map(() => 0);
    for (const s of segs) {
      secByType.set(
        s.tableTypeName,
        (secByType.get(s.tableTypeName) ?? 0) + (s.end - s.start) / 1000,
      );
      for (const p of splitByBusinessDay(s.start, s.end, ctx.clock))
        secByWeekday[weekdayOf(p.date)]! += p.seconds;
    }
    const perHour = (paise: number, sec: number) =>
      sec > 0 ? Math.round(paise / (sec / 3600)) : null;
    const names = new Set([...revByType.keys(), ...secByType.keys()]);
    return {
      from,
      to,
      note: "Table money after discounts and membership minutes, divided by hours the tables actually ran",
      byType: [...names].sort().map((name) => ({
        name,
        tablePaise: Math.round(revByType.get(name) ?? 0),
        seconds: Math.round(secByType.get(name) ?? 0),
        perHourPaise: perHour(revByType.get(name) ?? 0, secByType.get(name) ?? 0),
      })),
      byWeekday: WEEKDAYS.map((name, w) => ({
        weekday: w,
        name,
        tablePaise: Math.round(revByWeekday[w]!),
        seconds: Math.round(secByWeekday[w]!),
        perHourPaise: perHour(revByWeekday[w]!, secByWeekday[w]!),
      })),
    };
  }

  async function sessionsSummary(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 56);
    const r = await rows<{ date: string; total: number; minutes: string | null }>(
      db,
      sql`select b.business_date::text as date, b.total_paise as total,
            (select sum((l.meta->>'actualMinutes')::int) from bill_lines l
              where l.bill_id = b.id and l.line_type = 'table') as minutes
          from bills b
          where b.status = 'paid' and b.kind = 'session' and b.business_date between ${from} and ${to}`,
    );
    const weeks = new Map<string, { bills: number; total: number; minutes: number }>();
    for (const x of r) {
      const k = addDays(from, Math.floor(daysBetween(from, x.date) / 7) * 7);
      const w = weeks.get(k) ?? { bills: 0, total: 0, minutes: 0 };
      w.bills++;
      w.total += num(x.total);
      w.minutes += num(x.minutes);
      weeks.set(k, w);
    }
    const bills = r.length;
    const total = r.reduce((s, x) => s + num(x.total), 0);
    const minutes = r.reduce((s, x) => s + num(x.minutes), 0);
    return {
      from,
      to,
      sessions: bills,
      averageMinutes: bills ? Math.round(minutes / bills) : null,
      averageBillPaise: bills ? Math.round(total / bills) : null,
      weeks: [...weeks.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([weekFrom, w]) => ({
          weekFrom,
          sessions: w.bills,
          averageMinutes: Math.round(w.minutes / w.bills),
          averageBillPaise: Math.round(w.total / w.bills),
        })),
    };
  }

  async function items(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 30);
    const r = await rows<Record<string, string | null>>(
      db,
      sql`select l.product_id, coalesce(p.name, min(l.description)) as name,
            sum(l.quantity) as qty, sum(l.amount_paise) as revenue,
            sum(l.quantity * l.unit_cost_paise) filter (where l.unit_cost_paise is not null) as cost,
            bool_or(l.unit_cost_paise is null) as cost_missing
          from bills b join bill_lines l on l.bill_id = b.id
          left join products p on p.id = l.product_id
          where b.status = 'paid' and l.line_type = 'item' and b.business_date between ${from} and ${to}
          group by l.product_id, p.name`,
    );
    const list = r.map((x) => {
      const revenue = num(x.revenue);
      const cost = x.cost === null ? null : num(x.cost);
      const profit = cost === null ? null : revenue - cost;
      return {
        productId: x.product_id,
        name: x.name ?? "",
        quantity: num(x.qty),
        revenuePaise: revenue,
        costPaise: cost,
        profitPaise: profit,
        marginPercent: profit === null ? null : pct(profit, revenue),
        costMissing:
          x.cost_missing === (true as unknown as string) || String(x.cost_missing) === "true",
      };
    });
    const byProfit = list
      .filter((x) => x.profitPaise !== null)
      .sort((a, b) => b.profitPaise! - a.profitPaise!);
    return {
      from,
      to,
      totals: {
        revenuePaise: list.reduce((s, x) => s + x.revenuePaise, 0),
        profitPaise: list.reduce((s, x) => s + (x.profitPaise ?? 0), 0),
      },
      items: list.sort((a, b) => b.revenuePaise - a.revenuePaise),
      top: byProfit.slice(0, 10),
      bottom: byProfit.slice(-10).reverse(),
    };
  }

  async function stockOutlook(ctx: DashCtx) {
    const t = ctx.thresholds;
    const salesFrom = addDays(ctx.today, -13);
    const r = await rows<{
      id: string;
      name: string;
      unit_label: string;
      low_stock_level: number;
      created_at: Date;
      stock: string | null;
      sold14: string | null;
      last_sale: string | null;
    }>(
      db,
      sql`select p.id, p.name, p.unit_label, p.low_stock_level, p.created_at, ps.quantity as stock,
            (select sum(l.quantity) from bill_lines l join bills b on b.id = l.bill_id
              where l.product_id = p.id and b.status = 'paid' and l.line_type = 'item'
                and b.business_date between ${salesFrom} and ${ctx.today}) as sold14,
            (select max(b.business_date)::text from bill_lines l join bills b on b.id = l.bill_id
              where l.product_id = p.id and b.status = 'paid' and l.line_type = 'item') as last_sale
          from products p left join product_stock ps on ps.product_id = p.id
          where p.is_active and p.track_stock
          order by p.sort_order, p.name`,
    );
    const items = r.map((x) => {
      const stock = num(x.stock);
      const sold = num(x.sold14);
      const perDay = sold / 14;
      const daysLeft = perDay > 0 ? Math.max(0, Math.floor((stock / perDay) * 10) / 10) : null;
      const quietSince = x.last_sale ?? null;
      const ageDays = Math.floor(
        (ctx.now.getTime() - new Date(x.created_at).getTime()) / 86_400_000,
      );
      const dead =
        stock > 0 &&
        (quietSince
          ? daysBetween(quietSince, ctx.today) >= t.deadStockDays
          : ageDays >= t.deadStockDays);
      return {
        productId: x.id,
        name: x.name,
        unitLabel: x.unit_label,
        stock,
        soldLast14Days: sold,
        perDay: Math.round(perDay * 10) / 10,
        daysLeft,
        lastSaleDate: x.last_sale,
        // Out of stock only matters for something that sells; zero of a slow item is not news.
        runningOut: stock < 0 || (daysLeft !== null && daysLeft <= t.runOutDays),
        negative: stock < 0,
        dead,
      };
    });
    return {
      window: "sales rate from the last 14 days",
      runOutDays: t.runOutDays,
      deadStockDays: t.deadStockDays,
      items,
    };
  }

  async function customersReport(ctx: DashCtx, q: { days: number }) {
    const from = addDays(ctx.today, -(q.days - 1));
    const spend = await rows<{ id: string; name: string; total: string; visits: string }>(
      db,
      sql`select c.id, c.name, sum(b.total_paise) as total, count(*) filter (where b.kind <> 'recharge') as visits
          from bills b join customers c on c.id = b.customer_id
          where b.status = 'paid' and b.business_date between ${from} and ${ctx.today}
          group by c.id, c.name order by total desc limit 10`,
    );
    const segs = await playIn(ctx, from, ctx.today);
    const secByCustomer = new Map<string, number>();
    for (const s of segs)
      if (s.customerId)
        secByCustomer.set(
          s.customerId,
          (secByCustomer.get(s.customerId) ?? 0) + (s.end - s.start) / 1000,
        );
    const topHourIds = [...secByCustomer.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const names = topHourIds.length
      ? await rows<{ id: string; name: string }>(
          db,
          sql`select id, name from customers where id in (${sql.join(
            topHourIds.map(([id]) => sql`${id}::uuid`),
            sql`, `,
          )})`,
        )
      : [];
    const nameOf = new Map(names.map((n) => [n.id, n.name]));
    const [nr] = await rows<{ new: string; returning: string }>(
      db,
      sql`with first as (
            select customer_id, min(business_date) as first_date,
              bool_or(business_date between ${from} and ${ctx.today}) as active
            from bills where status = 'paid' and customer_id is not null group by customer_id)
          select count(*) filter (where active and first_date >= ${from}) as new,
                 count(*) filter (where active and first_date < ${from}) as returning
          from first`,
    );
    const lapsed = await rows<{
      id: string;
      name: string;
      phone: string | null;
      last_visit: string;
      due: string | null;
      minutes: string | null;
    }>(
      db,
      sql`select c.id, c.name, c.phone, v.last_visit::text as last_visit, cb.due_paise as due,
            (select sum(minutes_remaining) from free_minute_lots f
              where f.customer_id = c.id and (f.expires_at is null or f.expires_at > ${ctx.now.toISOString()})) as minutes
          from customers c
          join (select customer_id, max(business_date) as last_visit from bills
                where status = 'paid' and kind <> 'recharge' and customer_id is not null group by customer_id) v
            on v.customer_id = c.id
          left join customer_balance cb on cb.customer_id = c.id
          where c.is_active and v.last_visit < ${addDays(ctx.today, -30)}
          order by coalesce(cb.due_paise, 0) desc, v.last_visit desc limit 50`,
    );
    return {
      days: q.days,
      from,
      to: ctx.today,
      topBySpend: spend.map((x) => ({
        customerId: x.id,
        name: x.name,
        totalPaise: num(x.total),
        visits: num(x.visits),
      })),
      topByHours: topHourIds.map(([id, s]) => ({
        customerId: id,
        name: nameOf.get(id) ?? "",
        seconds: Math.round(s),
      })),
      newCustomers: num(nr?.new),
      returningCustomers: num(nr?.returning),
      notSeen30Days: lapsed.map((x) => ({
        customerId: x.id,
        name: x.name,
        phone: x.phone,
        lastVisitDate: x.last_visit,
        duePaise: Math.max(0, num(x.due)),
        membershipMinutes: num(x.minutes),
      })),
    };
  }

  async function memberships(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 30);
    const sales = await rows<{
      plan_id: string | null;
      name: string | null;
      n: string;
      amount: string;
      minutes: string;
    }>(
      db,
      sql`select l.meta->>'planId' as plan_id, p.name, count(*) as n, sum(l.amount_paise) as amount,
            sum((l.meta->>'minutes')::int) as minutes
          from bills b join bill_lines l on l.bill_id = b.id
          left join membership_plans p on p.id::text = l.meta->>'planId'
          where b.status = 'paid' and l.line_type = 'recharge' and b.business_date between ${from} and ${to}
          group by 1, 2 order by amount desc`,
    );
    const nowIso = ctx.now.toISOString();
    const soon = new Date(
      ctx.now.getTime() + ctx.thresholds.expiringDays * 86_400_000,
    ).toISOString();
    const [held] = await rows<{ minutes: string; members: string }>(
      db,
      sql`select coalesce(sum(minutes_remaining), 0) as minutes, count(distinct customer_id) as members
          from free_minute_lots where minutes_remaining > 0 and (expires_at is null or expires_at > ${nowIso})`,
    );
    const expiring = await rows<{
      id: string;
      name: string;
      phone: string | null;
      minutes: string;
      expires: Date;
    }>(
      db,
      sql`select c.id, c.name, c.phone, sum(f.minutes_remaining) as minutes, min(f.expires_at) as expires
          from free_minute_lots f join customers c on c.id = f.customer_id
          where f.minutes_remaining > 0 and f.expires_at > ${nowIso} and f.expires_at <= ${soon}
          group by c.id, c.name, c.phone order by expires`,
    );
    const [share] = await rows<{ free: string | null; played: string | null }>(
      db,
      sql`select sum((l.meta->>'freeMinutes')::int) as free, sum((l.meta->>'actualMinutes')::int) as played
          from bills b join bill_lines l on l.bill_id = b.id
          where b.status = 'paid' and l.line_type = 'table' and b.business_date between ${from} and ${to}`,
    );
    return {
      from,
      to,
      salesByPlan: sales.map((s) => ({
        planId: s.plan_id,
        name: s.name ?? "Plan removed",
        sold: num(s.n),
        amountPaise: num(s.amount),
        minutes: num(s.minutes),
      })),
      minutesHeld: num(held?.minutes),
      members: num(held?.members),
      expiringDays: ctx.thresholds.expiringDays,
      expiring: expiring.map((e) => ({
        customerId: e.id,
        name: e.name,
        phone: e.phone,
        minutes: num(e.minutes),
        expiresAt: new Date(e.expires).toISOString(),
      })),
      membershipMinutesUsed: num(share?.free),
      minutesPlayed: num(share?.played),
      membershipSharePercent: pct(num(share?.free), num(share?.played)),
    };
  }

  /** Discount given per rule, and minutes played inside each active rule's window against the 4 weeks before. */
  async function discountsReport(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 28);
    const given = await rows<{
      rule_id: string;
      name: string;
      amount: string;
      minutes: string;
      bills: string;
    }>(
      db,
      sql`select l.meta->'rule'->>'id' as rule_id, max(l.meta->'rule'->>'name') as name,
            -sum(l.amount_paise) as amount, sum((l.meta->>'discountedMinutes')::int) as minutes,
            count(distinct b.id) as bills
          from bills b join bill_lines l on l.bill_id = b.id
          where b.status = 'paid' and l.line_type = 'discount' and b.business_date between ${from} and ${to}
          group by 1 order by amount desc`,
    );
    const rules = await rows<{
      id: string;
      name: string;
      scope: string;
      table_type_id: string | null;
      table_id: string | null;
      days_of_week: number[];
      start_time: string;
      end_time: string;
    }>(
      db,
      sql`select id, name, scope, table_type_id, table_id, days_of_week, start_time, end_time
          from discounts where is_active order by created_at`,
    );
    const n = daysBetween(from, to) + 1;
    const prevFrom = addDays(from, -28);
    const cur = await playIn(ctx, from, to);
    const prev = await playIn(ctx, prevFrom, addDays(from, -1));
    const windowMinutes = (r: (typeof rules)[number], segs: typeof cur) => {
      const start = hhmm(r.start_time);
      const end = hhmm(r.end_time);
      const days = r.days_of_week.map(Number);
      let m = 0;
      for (const s of segs) {
        if (r.scope === "table" && s.tableId !== r.table_id) continue;
        if (r.scope === "table_type" && s.tableTypeId !== r.table_type_id) continue;
        const off = tzOffsetMs(new Date(s.start), ctx.clock.timeZone);
        for (let t = s.start; t < s.end; t += 60_000) {
          const local = new Date(t + off);
          const mins = local.getUTCHours() * 60 + local.getUTCMinutes();
          const dow = local.getUTCDay();
          const inside =
            start < end
              ? mins >= start && mins < end && days.includes(dow)
              : (mins >= start && days.includes(dow)) ||
                (mins < end && days.includes((dow + 6) % 7));
          if (inside) m += Math.min(60_000, s.end - t) / 60_000;
        }
      }
      return m;
    };
    return {
      from,
      to,
      given: given.map((g) => ({
        ruleId: g.rule_id,
        name: g.name,
        amountPaise: num(g.amount),
        discountedMinutes: num(g.minutes),
        bills: num(g.bills),
      })),
      windows: rules.map((r) => {
        const now = windowMinutes(r, cur);
        const before = windowMinutes(r, prev);
        // Per week, so ranges of any length compare fairly with the 4 weeks before.
        const perWeekNow = (now / n) * 7;
        const perWeekBefore = before / 4;
        return {
          ruleId: r.id,
          name: r.name,
          minutesPerWeek: Math.round(perWeekNow),
          previousMinutesPerWeek: Math.round(perWeekBefore),
          changePercent: change(perWeekNow, perWeekBefore),
        };
      }),
      comparedWith: "the 4 weeks before the range",
    };
  }

  async function rounding(ctx: DashCtx, q: { from?: string; to?: string }) {
    const { from, to } = rangeOf(ctx, q, 28);
    const r = await rows<{
      name: string;
      played: string;
      billed: string;
      extra: string;
      money: string;
    }>(
      db,
      sql`select coalesce(l.meta->>'tableTypeName', 'Unknown') as name,
            sum((l.meta->>'actualMinutes')::int) as played,
            sum((l.meta->>'billedMinutes')::int) as billed,
            sum((l.meta->>'extraMinutes')::int) as extra,
            sum(round((l.meta->>'extraMinutes')::numeric * (l.meta->>'ratePerHourPaise')::numeric / 60)) as money
          from bills b join bill_lines l on l.bill_id = b.id
          where b.status = 'paid' and l.line_type = 'table' and b.business_date between ${from} and ${to}
          group by 1 order by 1`,
    );
    const byType = r.map((x) => ({
      name: x.name,
      playedMinutes: num(x.played),
      billedMinutes: num(x.billed),
      extraMinutes: num(x.extra),
      extraPaise: num(x.money),
    }));
    return {
      from,
      to,
      note: "Billed minus played minutes (rounding and minimum charge), at each table's hourly rate before discounts",
      byType,
      totals: {
        playedMinutes: byType.reduce((s, x) => s + x.playedMinutes, 0),
        billedMinutes: byType.reduce((s, x) => s + x.billedMinutes, 0),
        extraMinutes: byType.reduce((s, x) => s + x.extraMinutes, 0),
        extraPaise: byType.reduce((s, x) => s + x.extraPaise, 0),
      },
    };
  }

  /** Counts for the last 7 days against the weekly average of the 4 weeks before, by user. */
  async function watchlist(ctx: DashCtx) {
    const weekFrom = addDays(ctx.today, -6);
    const baseFrom = addDays(weekFrom, -28);
    const weekStart = dayStart(weekFrom, ctx.clock).toISOString();
    const baseStart = dayStart(baseFrom, ctx.clock).toISOString();
    const events = await rows<{
      kind: string;
      user_name: string | null;
      this_week: string;
      before: string;
    }>(
      db,
      sql`with ev as (
            select case
                when a.action in ('session.void', 'counter_tab.void') then 'voids'
                when a.action = 'bill.reopen' then 'reopens'
                when a.action in ('session.item_remove', 'counter_tab.item_remove') then 'itemRemovals'
                when a.action in ('credit.adjustment', 'credit.writeoff', 'membership.adjust_minutes') then 'accountChanges'
              end as kind, a.user_id, a.at as at
            from audit_logs a
            where a.at >= ${baseStart} and a.action in ('session.void', 'counter_tab.void', 'bill.reopen',
              'session.item_remove', 'counter_tab.item_remove', 'credit.adjustment', 'credit.writeoff', 'membership.adjust_minutes')
            union all
            select 'billAdjustments', b.closed_by, b.closed_at from bills b
            where b.adjustment_paise <> 0 and b.closed_at >= ${baseStart}
            union all
            select 'stockWriteDowns', m.created_by, m.created_at from stock_movements m
            where m.reason = 'adjustment' and m.quantity_delta < 0 and m.created_at >= ${baseStart})
          select ev.kind, u.name as user_name,
            count(*) filter (where ev.at >= ${weekStart}) as this_week,
            count(*) filter (where ev.at < ${weekStart}) as before
          from ev left join users u on u.id = ev.user_id
          group by 1, 2`,
    );
    const kinds = [
      { key: "voids", label: "Voided tables and tabs" },
      { key: "reopens", label: "Bills reopened" },
      { key: "billAdjustments", label: "Bills with a manual adjustment" },
      { key: "itemRemovals", label: "Items removed" },
      { key: "accountChanges", label: "Credit and membership adjustments, write-offs" },
      { key: "stockWriteDowns", label: "Stock adjusted down" },
    ];
    const closings = await rows<{ date: string; diff: number }>(
      db,
      sql`select business_date::text as date, difference_paise as diff from day_closings
          where business_date between ${weekFrom} and ${ctx.today} and reopened_at is null
          order by business_date`,
    );
    return {
      window: "the last 7 days, against the weekly average of the 4 weeks before",
      from: weekFrom,
      to: ctx.today,
      items: kinds.map((k) => {
        const mine = events.filter((e) => e.kind === k.key);
        return {
          key: k.key,
          label: k.label,
          thisWeek: mine.reduce((s, e) => s + num(e.this_week), 0),
          weeklyAverage: Math.round((mine.reduce((s, e) => s + num(e.before), 0) / 4) * 10) / 10,
          byUser: mine
            .map((e) => ({
              name: e.user_name ?? "System",
              thisWeek: num(e.this_week),
              weeklyAverage: Math.round((num(e.before) / 4) * 10) / 10,
            }))
            .filter((u) => u.thisWeek > 0 || u.weeklyAverage > 0)
            .sort((a, b) => b.thisWeek - a.thisWeek),
        };
      }),
      cashDifferences: closings
        .filter((c) => num(c.diff) !== 0)
        .map((c) => ({ date: c.date, differencePaise: num(c.diff) })),
    };
  }

  return {
    today,
    revenue,
    weekdayPattern,
    paymentMix,
    creditHistory,
    utilisation,
    peakHours,
    yield: yieldReport,
    sessionsSummary,
    items,
    stockOutlook,
    customers: customersReport,
    memberships,
    discounts: discountsReport,
    rounding,
    watchlist,
    playIn,
  };
}

function hhmm(s: string) {
  const [h, m] = s.split(":").map(Number);
  return h! * 60 + m!;
}

export type Analytics = ReturnType<typeof createAnalytics>;
