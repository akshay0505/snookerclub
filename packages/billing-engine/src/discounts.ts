import type { BillContext, BillStep, SegmentGroup } from "./pipeline.js";
import { roundDiv } from "./pipeline.js";
import type { DiscountRule } from "./types.js";

const DEFAULT_TZ = "Asia/Kolkata";
const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

interface LocalTime {
  date: string; // YYYY-MM-DD
  dow: number; // 0 = Sunday
  minutes: number; // since local midnight
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      weekday: "short",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Wall-clock date, weekday and minute in the club's time zone (daylight saving included). */
export function localTime(at: Date, timeZone: string): LocalTime {
  const parts = formatter(timeZone).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    dow: WEEKDAY[get("weekday")] ?? 0,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

function previousDate(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
}

const hhmm = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h! * 60 + m!;
};

function validOn(rule: DiscountRule, date: string) {
  return (!rule.validFrom || date >= rule.validFrom) && (!rule.validTo || date <= rule.validTo);
}

/** Is this club-local moment inside the rule's window (ignoring table scope)? */
function inWindow(rule: DiscountRule, t: LocalTime): boolean {
  const start = hhmm(rule.startTime);
  const end = hhmm(rule.endTime);
  if (start === end) return false;
  if (start < end) {
    return (
      t.minutes >= start &&
      t.minutes < end &&
      rule.daysOfWeek.includes(t.dow) &&
      validOn(rule, t.date)
    );
  }
  // Crosses midnight: the evening part belongs to today, the early-morning part to yesterday.
  if (t.minutes >= start) return rule.daysOfWeek.includes(t.dow) && validOn(rule, t.date);
  if (t.minutes < end)
    return rule.daysOfWeek.includes((t.dow + 6) % 7) && validOn(rule, previousDate(t.date));
  return false;
}

function inScope(rule: DiscountRule, table: { tableId: string; tableTypeId?: string | null }) {
  if (rule.scope === "all") return true;
  if (rule.scope === "table") return rule.tableId === table.tableId;
  return !!table.tableTypeId && rule.tableTypeId === table.tableTypeId;
}

/** Whether an offer is running at this moment on this table: used for the board tag. */
export function ruleAppliesAt(
  rule: DiscountRule,
  at: Date,
  timeZone: string,
  table: { tableId: string; tableTypeId?: string | null },
) {
  return rule.isActive && inScope(rule, table) && inWindow(rule, localTime(at, timeZone));
}

/**
 * The start instant of every billed minute of a group, in order. Played minutes follow the
 * group's parts (pauses skipped). Minutes added by rounding come right after the last part ends;
 * minutes removed by rounding down are the last ones.
 */
function billedMinuteStarts(g: SegmentGroup): Date[] {
  const parts = g.parts.map((p) => ({ start: Date.parse(p.startedAt), seconds: p.seconds }));
  const out: Date[] = [];
  let part = 0; // current part
  let before = 0; // played seconds in the parts before `part`
  for (let k = 0; k < g.billedMinutes; k++) {
    const offset = k * 60; // played seconds before this minute
    while (part < parts.length && offset - before >= parts[part]!.seconds) {
      before += parts[part]!.seconds;
      part++;
    }
    if (part < parts.length) {
      out.push(new Date(parts[part]!.start + (offset - before) * 1000));
    } else {
      // Past the end (minutes added by rounding): carry on from where the last part ended.
      const last = parts.at(-1);
      const end = last ? last.start + last.seconds * 1000 : 0;
      out.push(new Date(end + (offset - before) * 1000));
    }
  }
  return out;
}

interface Evaluation {
  rule: DiscountRule;
  savingPaise: number;
  minutes: number;
  perGroup: { tableId: string; tableName: string; ratePerHourPaise: number; minutes: number }[];
}

function evaluate(
  rule: DiscountRule,
  groups: SegmentGroup[],
  minuteStarts: Date[][],
  tz: string,
  tableCharge: number,
): Evaluation {
  const perGroup = groups.map((g, i) => {
    const minutes = inScope(rule, g)
      ? minuteStarts[i]!.filter((at) => inWindow(rule, localTime(at, tz))).length
      : 0;
    return {
      tableId: g.tableId,
      tableName: g.tableName,
      ratePerHourPaise: g.ratePerHourPaise,
      minutes,
    };
  });
  const minutes = perGroup.reduce((s, g) => s + g.minutes, 0);
  let saving = 0;
  if (minutes > 0) {
    if (rule.type === "percent") {
      const bp = rule.percentBasisPoints ?? 0;
      saving = perGroup.reduce(
        (s, g) => s + roundDiv(g.minutes * g.ratePerHourPaise * bp, 60 * 10_000),
        0,
      );
    } else if (rule.type === "flat") {
      saving = rule.flatAmountPaise ?? 0;
    } else {
      const override = rule.overrideRatePerHourPaise ?? Infinity;
      saving = perGroup.reduce(
        (s, g) =>
          s +
          (override < g.ratePerHourPaise
            ? roundDiv(g.minutes * (g.ratePerHourPaise - override), 60)
            : 0),
        0,
      );
    }
  }
  return { rule, savingPaise: Math.max(0, Math.min(saving, tableCharge)), minutes, perGroup };
}

/**
 * Step: the single best time-and-table discount, as its own negative line.
 * With no rules (or none matching) it adds nothing, so results equal Phase 1 exactly.
 */
export const discounts: BillStep = {
  name: "discounts",
  run(ctx: BillContext) {
    const rules = (ctx.input.discounts ?? []).filter((r) => r.isActive);
    if (!rules.length || !ctx.groups.length) return;
    const tz = ctx.input.timeZone ?? DEFAULT_TZ;
    const tableCharge = ctx.lines
      .filter((l) => l.lineType === "table")
      .reduce((s, l) => s + l.amountPaise, 0);
    if (tableCharge <= 0) return;
    // Only paid minutes can be discounted: each group's first `freeMinutes` are free.
    const minuteStarts = ctx.groups.map((g) => billedMinuteStarts(g).slice(g.freeMinutes));

    const ordered = [...rules].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
    const evaluations = ordered.map((r) => evaluate(r, ctx.groups, minuteStarts, tz, tableCharge));
    const best = evaluations.reduce<Evaluation | null>(
      (b, e) => (e.savingPaise > (b?.savingPaise ?? 0) ? e : b),
      null,
    );
    if (!best) return;

    const r = best.rule;
    ctx.lines.push({
      lineType: "discount",
      description: r.type === "flat" ? r.name : `${r.name}: ${best.minutes} min`,
      quantity: 1,
      unitAmountPaise: -best.savingPaise,
      amountPaise: -best.savingPaise,
      productId: null,
      unitCostPaise: null,
      meta: {
        rule: r,
        discountedMinutes: best.minutes,
        perSegment: best.perGroup,
        considered: evaluations.map((e) => ({
          id: e.rule.id,
          name: e.rule.name,
          savingPaise: e.savingPaise,
        })),
        timeZone: tz,
      },
    });
  },
};
