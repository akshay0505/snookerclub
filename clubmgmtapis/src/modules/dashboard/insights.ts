import { formatPaise } from "@snooker/billing-engine";
import { sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { WEEKDAYS, typicalDay, type Analytics } from "./analytics.js";
import { creditCustomers } from "./credit.js";
import { num, rows, type DashCtx } from "./context.js";
import { addDays, dateList, dayRange, dayStart, weekdayOf } from "./days.js";
import { creditByDay, revenueByDay } from "./money.js";
import { segmentsBetween, splitByLocalHour, totalSeconds } from "./play.js";

/**
 * Plain-language cards from fixed rules (docs/phase-6 section 7). Each states its window.
 * Rules run when the dashboard loads; nothing is stored.
 */
export interface InsightCard {
  key: string;
  /** 1 = act now … 3 = good to know. */
  priority: 1 | 2 | 3;
  tone: "warning" | "info" | "good";
  title: string;
  text: string;
  window: string;
  link: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const hourLabel = (h: number) => {
  const x = h % 24;
  const suffix = x < 12 ? "am" : "pm";
  const twelve = x % 12 === 0 ? 12 : x % 12;
  return `${twelve} ${suffix}`;
};

export function createInsights(deps: { db: Db; analytics: Analytics }) {
  const { db, analytics } = deps;

  async function creditCards(ctx: DashCtx, cards: InsightCard[]) {
    const t = ctx.thresholds;
    const list = await creditCustomers(db, ctx);
    const overdue = list.filter((c) => c.ageing.overduePaise > 0);
    if (overdue.length) {
      const amount = overdue.reduce((s, c) => s + c.ageing.overduePaise, 0);
      cards.push({
        key: "credit_overdue",
        priority: 1,
        tone: "warning",
        title: "Credit overdue",
        text: `${formatPaise(amount)} is owed by ${plural(overdue.length, "customer")} for more than ${ctx.overdueDays} days`,
        window: `older than ${ctx.overdueDays} days`,
        link: "/dashboard/?section=credit&filter=overdue",
      });
    }
    const atRisk = list.filter((c) => c.atRisk);
    if (atRisk.length) {
      const amount = atRisk.reduce((s, c) => s + c.ageing.duePaise, 0);
      cards.push({
        key: "at_risk",
        priority: 1,
        tone: "warning",
        title: "Dues at risk",
        text: `${plural(atRisk.length, "customer")} with overdue dues (${formatPaise(amount)} in all) ${atRisk.length === 1 ? "has" : "have"} not visited for ${t.atRiskNoVisitDays} days or more`,
        window: `no visit in ${t.atRiskNoVisitDays} days`,
        link: "/dashboard/?section=credit&filter=at_risk",
      });
    }
    const near = list.filter((c) => c.nearLimit);
    if (near.length) {
      cards.push({
        key: "near_limit",
        priority: 2,
        tone: "warning",
        title: "Near credit limit",
        text: `${plural(near.length, "customer")} ${near.length === 1 ? "is" : "are"} using ${t.nearLimitPercent}% or more of ${near.length === 1 ? "their" : "their"} credit limit: ${near
          .slice(0, 3)
          .map((c) => c.name)
          .join(", ")}${near.length > 3 ? "…" : ""}`,
        window: "now",
        link: "/dashboard/?section=credit&filter=near_limit",
      });
    }
  }

  async function heavyCredit(ctx: DashCtx, cards: InsightCard[]) {
    const today = (await creditByDay(db, ctx.today, ctx.today)).get(ctx.today);
    const given = (today?.givenPaise ?? 0) - (today?.cancelledPaise ?? 0);
    if (given <= 0) return;
    const typical = await typicalDay(db, ctx);
    if (!typical.days.length || typical.creditGivenPaise <= 0) return;
    if (given > ctx.thresholds.heavyCreditMultiple * typical.creditGivenPaise) {
      cards.push({
        key: "heavy_credit_today",
        priority: 2,
        tone: "warning",
        title: "Heavy credit today",
        text: `${formatPaise(given)} given on credit so far today, against a usual ${formatPaise(typical.creditGivenPaise)} by this time`,
        window: "today against the same weekday in the last 4 weeks",
        link: "/dashboard/?section=credit",
      });
    }
  }

  async function stockCards(ctx: DashCtx, cards: InsightCard[]) {
    const s = await analytics.stockOutlook(ctx);
    const out = s.items.filter((i) => i.runningOut);
    if (out.length) {
      const names = out
        .slice(0, 4)
        .map((i) =>
          i.negative
            ? `${i.name} (below zero)`
            : i.stock <= 0
              ? `${i.name} (none left)`
              : `${i.name} (~${i.daysLeft} days)`,
        )
        .join(", ");
      cards.push({
        key: "running_out",
        priority: 1,
        tone: "warning",
        title: "Low or running out",
        text: `${names}${out.length > 4 ? ` and ${out.length - 4} more` : ""}`,
        window: `next ${ctx.thresholds.runOutDays} days at the last 14 days' sales`,
        link: "/dashboard/?section=items",
      });
    }
    const dead = s.items.filter((i) => i.dead);
    if (dead.length) {
      cards.push({
        key: "dead_stock",
        priority: 3,
        tone: "info",
        title: "Dead stock",
        text: `${plural(dead.length, "product")} in stock with no sale in ${ctx.thresholds.deadStockDays} days: ${dead
          .slice(0, 4)
          .map((i) => i.name)
          .join(", ")}${dead.length > 4 ? "…" : ""}`,
        window: `last ${ctx.thresholds.deadStockDays} days`,
        link: "/dashboard/?section=items",
      });
    }
  }

  /** The longest run of quiet hours (inside opening hours) on any weekday over the last 4 weeks. */
  async function quietSlot(ctx: DashCtx, cards: InsightCard[]) {
    const t = ctx.thresholds;
    const to = addDays(ctx.today, -1);
    const from = addDays(to, -27);
    const segs = await segmentsBetween(
      db,
      dayStart(from, ctx.clock),
      dayStart(ctx.today, ctx.clock),
      ctx.now,
    );
    if (!segs.length) return;
    const [tb] = await rows<{ n: string }>(
      db,
      sql`select count(*) as n from snooker_tables where is_active`,
    );
    const tables = num(tb?.n);
    if (!tables) return;
    const minutes = WEEKDAYS.map(() => Array.from({ length: 24 }, () => 0));
    for (const s of segs)
      for (const p of splitByLocalHour(s.start, s.end, ctx.clock.timeZone))
        minutes[p.weekday]![p.hour]! += p.seconds / 60;
    // Only weeks the club was using the app: from the first day with any play.
    const firstPlay = segs[0]!.start;
    const occ = WEEKDAYS.map(() => 0);
    for (const d of dateList(from, to))
      if (dayRange(d, ctx.clock).end.getTime() > firstPlay) occ[weekdayOf(d)]!++;
    const open = openHoursList(ctx);
    let best: { weekday: number; from: number; hours: number; percent: number } | null = null;
    for (let w = 0; w < 7; w++) {
      if (occ[w]! < 2) continue;
      let runStart = -1;
      let runMinutes = 0;
      const flush = (endIdx: number) => {
        const len = endIdx - runStart;
        if (runStart >= 0 && len >= t.quietMinHours) {
          const percent = (runMinutes / (tables * 60 * occ[w]! * len)) * 100;
          if (!best || len > best.hours || (len === best.hours && percent < best.percent))
            best = { weekday: w, from: open[runStart]!, hours: len, percent };
        }
        runStart = -1;
        runMinutes = 0;
      };
      open.forEach((hour, i) => {
        const m = minutes[w]![hour]!;
        const util = (m / (tables * 60 * occ[w]!)) * 100;
        const contiguous = i === 0 || (open[i - 1]! + 1) % 24 === hour;
        if (util < t.quietUtilisationPercent && contiguous) {
          if (runStart < 0) runStart = i;
          runMinutes += m;
        } else {
          flush(i);
          if (util < t.quietUtilisationPercent) {
            runStart = i;
            runMinutes = m;
          }
        }
      });
      flush(open.length);
    }
    if (!best) return;
    const b = best as { weekday: number; from: number; hours: number; percent: number };
    const dayName = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][
      b.weekday
    ];
    cards.push({
      key: "quiet_slot",
      priority: 3,
      tone: "info",
      title: "Quiet slot",
      text: `${dayName} ${hourLabel(b.from)} to ${hourLabel(b.from + b.hours)} tables are mostly idle (${Math.round(b.percent)}% used). A discount could help`,
      window: "over the last 4 weeks",
      link: "/dashboard/?section=utilisation",
    });
  }

  async function todayVsNormal(ctx: DashCtx, cards: InsightCard[]) {
    const typical = await typicalDay(db, ctx);
    if (!typical.days.length) return;
    const { start, end } = dayRange(ctx.today, ctx.clock);
    const seconds = totalSeconds(await segmentsBetween(db, start, end, ctx.now));
    const earned = (await revenueByDay(db, ctx.today, ctx.today)).get(ctx.today)?.totalPaise ?? 0;
    const limit = ctx.thresholds.todayVsNormalPercent;
    const diff = (now: number, usual: number) => (usual > 0 ? ((now - usual) / usual) * 100 : null);
    const dRev = diff(earned, typical.earnedPaise);
    const dHours = diff(seconds, typical.seconds);
    const parts: string[] = [];
    if (dRev !== null && Math.abs(dRev) > limit)
      parts.push(
        `revenue is ${Math.round(Math.abs(dRev))}% ${dRev > 0 ? "above" : "below"} normal (${formatPaise(earned)} against ${formatPaise(typical.earnedPaise)})`,
      );
    if (dHours !== null && Math.abs(dHours) > limit)
      parts.push(
        `hours run are ${Math.round(Math.abs(dHours))}% ${dHours > 0 ? "above" : "below"} normal`,
      );
    if (!parts.length) return;
    const up = (dRev ?? dHours ?? 0) > 0;
    cards.push({
      key: "today_vs_normal",
      priority: 2,
      tone: up ? "good" : "warning",
      title: up ? "A busy day" : "A slow day",
      text: `So far today ${parts.join(", and ")}`,
      window: "today against the same weekday in the last 4 weeks, at this time of day",
      link: "/dashboard/",
    });
  }

  async function cashDifferences(ctx: DashCtx, cards: InsightCard[]) {
    const t = ctx.thresholds;
    const r = await rows<{ date: string; diff: number }>(
      db,
      sql`select business_date::text as date, difference_paise as diff from day_closings
          where business_date between ${addDays(ctx.today, -6)} and ${ctx.today} and reopened_at is null
            and abs(difference_paise) > ${t.cashDifferencePaise}`,
    );
    if (r.length >= t.cashDifferenceDays) {
      const net = r.reduce((s, x) => s + num(x.diff), 0);
      cards.push({
        key: "cash_difference",
        priority: 1,
        tone: "warning",
        title: "Cash differences",
        text: `Day-end cash was off by more than ${formatPaise(t.cashDifferencePaise)} on ${plural(r.length, "day")} this week (${formatPaise(Math.abs(net))} ${net < 0 ? "short" : "over"} in all)`,
        window: "the last 7 days",
        link: "/day-closing/",
      });
    }
  }

  async function voidsAndReopens(ctx: DashCtx, cards: InsightCard[]) {
    const { start } = dayRange(ctx.today, ctx.clock);
    const baseStart = dayStart(addDays(ctx.today, -28), ctx.clock);
    const [r] = await rows<{ today: string; before: string }>(
      db,
      sql`select count(*) filter (where at >= ${start.toISOString()}) as today,
                 count(*) filter (where at < ${start.toISOString()}) as before
          from audit_logs
          where action in ('session.void', 'counter_tab.void', 'bill.reopen') and at >= ${baseStart.toISOString()}`,
    );
    const today = num(r?.today);
    const usual = num(r?.before) / 28;
    const t = ctx.thresholds;
    if (today > t.voidsPerDay || (usual > 0 && today >= 2 && today > 2 * usual)) {
      cards.push({
        key: "unusual_voids",
        priority: 2,
        tone: "warning",
        title: "Unusual voids or reopens",
        text: `${plural(today, "void or reopen", "voids and reopens")} today, against a usual ${Math.round(usual * 10) / 10} a day`,
        window: "today against the daily average of the last 4 weeks",
        link: "/dashboard/?section=watchlist",
      });
    }
  }

  async function expiringMinutes(ctx: DashCtx, cards: InsightCard[]) {
    const soon = new Date(ctx.now.getTime() + ctx.thresholds.expiringDays * 86_400_000);
    const [r] = await rows<{ members: string; minutes: string }>(
      db,
      sql`select count(distinct customer_id) as members, coalesce(sum(minutes_remaining), 0) as minutes
          from free_minute_lots
          where minutes_remaining > 0 and expires_at > ${ctx.now.toISOString()} and expires_at <= ${soon.toISOString()}`,
    );
    const members = num(r?.members);
    if (!members) return;
    cards.push({
      key: "minutes_expiring",
      priority: 3,
      tone: "info",
      title: "Membership minutes expiring",
      text: `${plural(members, "member")} ${members === 1 ? "has" : "have"} ${num(r?.minutes)} minutes expiring in the next ${ctx.thresholds.expiringDays} days. A reminder call could bring them in`,
      window: `next ${ctx.thresholds.expiringDays} days`,
      link: "/dashboard/?section=memberships",
    });
  }

  return {
    async cards(ctx: DashCtx) {
      const cards: InsightCard[] = [];
      await creditCards(ctx, cards);
      await heavyCredit(ctx, cards);
      await stockCards(ctx, cards);
      await quietSlot(ctx, cards);
      await todayVsNormal(ctx, cards);
      await cashDifferences(ctx, cards);
      await voidsAndReopens(ctx, cards);
      await expiringMinutes(ctx, cards);
      cards.sort((a, b) => a.priority - b.priority);
      return {
        items: cards.slice(0, 6),
        more: Math.max(0, cards.length - 6),
        all: cards.map((c) => c.key),
      };
    },
  };
}

/** The club-local hours the club is open, in order (all 24 from the cut-off when not set). */
function openHoursList(ctx: DashCtx): number[] {
  if (!ctx.openingHours)
    return Array.from({ length: 24 }, (_, i) => (ctx.clock.cutoffHour + i) % 24);
  const start = Number(ctx.openingHours.opening.slice(0, 2));
  const n = Math.max(1, Math.floor(ctx.openingHours.hoursPerDay));
  return Array.from({ length: n }, (_, i) => (start + i) % 24);
}

export type Insights = ReturnType<typeof createInsights>;
