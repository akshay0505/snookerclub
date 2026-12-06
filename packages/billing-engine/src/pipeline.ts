import {
  BillingError,
  ROUNDING_STEPS,
  type BillInput,
  type BillLine,
  type BillResult,
  type RoundingRule,
  type TimeSummary,
} from "./types.js";

import { discounts as discountsStep } from "./discounts.js";

export const ENGINE_VERSION = "1.4.0";

/** Consecutive segments on the same table at the same rate, billed as one line. */
export interface SegmentGroup {
  tableId: string;
  tableName: string;
  tableTypeId: string | null;
  tableTypeName: string;
  ratePerHourPaise: number;
  seconds: number;
  /** Whole minutes from the cumulative split (sums exactly to actualMinutes). */
  actualMinutes: number;
  billedMinutes: number;
  /** Billed minutes covered by free-minute lots: the group's first minutes. */
  freeMinutes: number;
  parts: { startedAt: string; endedAt: string; seconds: number }[];
}

export interface BillContext {
  readonly input: BillInput;
  readonly now: Date;
  groups: SegmentGroup[];
  time: TimeSummary | null;
  lines: BillLine[];
  adjustmentPaise: number;
  freeMinutePlan: { lotId: string; minutes: number }[];
}

export interface BillStep {
  name: string;
  run(ctx: BillContext): void;
}

const toDate = (d: Date | string) => (d instanceof Date ? d : new Date(d));
const isInt = (n: number) => Number.isInteger(n);

/** Round half up for non-negative values, using integers only. */
export function roundDiv(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** Step 1: clip running segments to `now`, drop negative spans, merge same-table same-rate neighbours. */
export const normalizeSegments: BillStep = {
  name: "normalizeSegments",
  run(ctx) {
    for (const s of ctx.input.segments) {
      if (!isInt(s.ratePerHourPaise) || s.ratePerHourPaise < 0) {
        throw new BillingError("INVALID_SEGMENT", "Segment rate must be a whole number of paise");
      }
      const start = toDate(s.startedAt);
      const end = s.endedAt === null ? ctx.now : toDate(s.endedAt);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        throw new BillingError("INVALID_SEGMENT", "Segment has an invalid time");
      }
      const seconds = Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000));
      const part = { startedAt: start.toISOString(), endedAt: end.toISOString(), seconds };
      const last = ctx.groups.at(-1);
      if (last && last.tableId === s.tableId && last.ratePerHourPaise === s.ratePerHourPaise) {
        last.seconds += seconds;
        last.parts.push(part);
      } else {
        ctx.groups.push({
          tableId: s.tableId,
          tableName: s.tableName,
          tableTypeId: s.tableTypeId ?? null,
          tableTypeName: s.tableTypeName,
          ratePerHourPaise: s.ratePerHourPaise,
          seconds,
          actualMinutes: 0,
          billedMinutes: 0,
          freeMinutes: 0,
          parts: [part],
        });
      }
    }
  },
};

function validateRounding(r: RoundingRule | null): RoundingRule {
  const rule = r ?? { stepMinutes: 1, mode: "up", minChargeMinutes: 0 };
  if (!(ROUNDING_STEPS as readonly number[]).includes(rule.stepMinutes)) {
    throw new BillingError(
      "INVALID_ROUNDING",
      `Rounding step must be one of ${ROUNDING_STEPS.join(", ")} minutes`,
    );
  }
  if (rule.mode !== "up" && rule.mode !== "nearest") {
    throw new BillingError("INVALID_ROUNDING", "Rounding mode must be 'up' or 'nearest'");
  }
  if (!isInt(rule.minChargeMinutes) || rule.minChargeMinutes < 0) {
    throw new BillingError("INVALID_ROUNDING", "Minimum charge must be zero or more whole minutes");
  }
  return rule;
}

/**
 * Step 2: total minutes and rounding, applied once to the whole session.
 * - A trailing partial minute is not counted (whole minutes = floor(total seconds / 60)).
 * - up: next multiple of the step. nearest: closest multiple, a half step rounds up.
 * - Then the minimum charge.
 * - Extra minutes go to the final segment. Minutes removed by 'nearest' come off the final
 *   segment first, then earlier ones, never below zero.
 */
export const roundTime: BillStep = {
  name: "roundTime",
  run(ctx) {
    if (ctx.groups.length === 0) return;
    const rule = validateRounding(ctx.input.rounding);

    let cumulative = 0;
    let prevMinutes = 0;
    for (const g of ctx.groups) {
      cumulative += g.seconds;
      const upTo = Math.floor(cumulative / 60);
      g.actualMinutes = upTo - prevMinutes;
      g.billedMinutes = g.actualMinutes;
      prevMinutes = upTo;
    }
    const actualMinutes = prevMinutes;
    const step = rule.stepMinutes;
    const roundedMinutes =
      rule.mode === "up"
        ? Math.ceil(actualMinutes / step) * step
        : roundDiv(actualMinutes, step) * step;
    const billedMinutes = Math.max(roundedMinutes, rule.minChargeMinutes);

    let delta = billedMinutes - actualMinutes;
    if (delta > 0) {
      ctx.groups.at(-1)!.billedMinutes += delta;
    } else {
      for (let i = ctx.groups.length - 1; i >= 0 && delta < 0; i--) {
        const g = ctx.groups[i]!;
        const take = Math.min(g.billedMinutes, -delta);
        g.billedMinutes -= take;
        delta += take;
      }
    }

    ctx.time = {
      actualSeconds: cumulative,
      actualMinutes,
      roundedMinutes,
      billedMinutes,
      minChargeApplied: billedMinutes > roundedMinutes,
      stepMinutes: rule.stepMinutes,
      mode: rule.mode,
      minChargeMinutes: rule.minChargeMinutes,
    };
  },
};

/** Step 3: minutes × per-minute rate for each group, rounded to the nearest paisa per group. */
export const tableCharge: BillStep = {
  name: "tableCharge",
  run(ctx) {
    ctx.groups.forEach((g, i) => {
      const paid = g.billedMinutes - g.freeMinutes;
      const amount = roundDiv(paid * g.ratePerHourPaise, 60);
      const isLast = i === ctx.groups.length - 1;
      ctx.lines.push({
        lineType: "table",
        description: `${g.tableTypeName} · ${g.tableName} · ${g.billedMinutes} min${g.freeMinutes ? ` (${g.freeMinutes} from membership)` : ""}`,
        quantity: 1,
        unitAmountPaise: amount,
        amountPaise: amount,
        productId: null,
        unitCostPaise: null,
        meta: {
          tableId: g.tableId,
          tableName: g.tableName,
          tableTypeName: g.tableTypeName,
          ratePerHourPaise: g.ratePerHourPaise,
          actualSeconds: g.seconds,
          actualMinutes: g.actualMinutes,
          billedMinutes: g.billedMinutes,
          freeMinutes: g.freeMinutes,
          paidMinutes: paid,
          extraMinutes: g.billedMinutes - g.actualMinutes,
          parts: g.parts,
          ...(isLast && ctx.time ? { rounding: ctx.time } : {}),
        },
      });
    });
    const free = ctx.groups.reduce((s, g) => s + g.freeMinutes, 0);
    if (free > 0) {
      ctx.lines.push({
        lineType: "free_minutes",
        description: `Membership: ${free} min`,
        quantity: 1,
        unitAmountPaise: 0,
        amountPaise: 0,
        productId: null,
        unitCostPaise: null,
        meta: {
          minutes: free,
          lots: ctx.freeMinutePlan,
          perSegment: ctx.groups.map((g) => ({
            tableName: g.tableName,
            tableTypeName: g.tableTypeName,
            minutes: g.freeMinutes,
          })),
        },
      });
    }
  },
};

/**
 * Step: free minutes, after rounding and before pricing. Each segment group, in order, takes
 * minutes from lots for its table type (or any table) that have not expired at `now`: the lot
 * expiring first goes first, then the oldest. Produces a plan; the engine never changes lots.
 */
export const freeMinutes: BillStep = {
  name: "freeMinutes",
  run(ctx) {
    const lots = (ctx.input.freeMinuteLots ?? [])
      .filter(
        (l) =>
          l.minutesRemaining > 0 &&
          (l.expiresAt === null || Date.parse(l.expiresAt) > ctx.now.getTime()),
      )
      .map((l) => ({ ...l, left: l.minutesRemaining }))
      .sort(
        (a, b) =>
          (a.expiresAt === null ? Infinity : Date.parse(a.expiresAt)) -
            (b.expiresAt === null ? Infinity : Date.parse(b.expiresAt)) ||
          a.createdAt.localeCompare(b.createdAt) ||
          a.id.localeCompare(b.id),
      );
    if (!lots.length) return;
    const used = new Map<string, number>();
    for (const g of ctx.groups) {
      let need = g.billedMinutes;
      for (const l of lots) {
        if (need <= 0) break;
        if (l.left <= 0 || (l.tableTypeId !== null && l.tableTypeId !== g.tableTypeId)) continue;
        const take = Math.min(need, l.left);
        l.left -= take;
        need -= take;
        g.freeMinutes += take;
        used.set(l.id, (used.get(l.id) ?? 0) + take);
      }
    }
    ctx.freeMinutePlan = lots
      .filter((l) => used.has(l.id))
      .map((l) => ({ lotId: l.id, minutes: used.get(l.id)! }));
  },
};

/** Step 4: item lines. The same product at the same price becomes one line. */
export const itemLines: BillStep = {
  name: "itemLines",
  run(ctx) {
    const byKey = new Map<string, BillLine>();
    for (const it of ctx.input.items) {
      if (!isInt(it.quantity) || it.quantity <= 0) {
        throw new BillingError("INVALID_ITEM", "Item quantity must be a whole number above zero");
      }
      if (!isInt(it.unitPricePaise) || it.unitPricePaise < 0) {
        throw new BillingError("INVALID_ITEM", "Item price must be a whole number of paise");
      }
      const key = `${it.productId ?? it.name}|${it.unitPricePaise}`;
      const line = byKey.get(key);
      if (line) {
        line.quantity += it.quantity;
        line.amountPaise = line.quantity * line.unitAmountPaise;
      } else {
        const l: BillLine = {
          lineType: "item",
          description: it.name,
          quantity: it.quantity,
          unitAmountPaise: it.unitPricePaise,
          amountPaise: it.quantity * it.unitPricePaise,
          productId: it.productId,
          unitCostPaise: it.unitCostPaise ?? null,
          meta: {},
        };
        byKey.set(key, l);
        ctx.lines.push(l);
      }
    }
  },
};

/** Step 5: one optional signed manual adjustment (admin only; the API enforces who may send it). */
export const adjustment: BillStep = {
  name: "adjustment",
  run(ctx) {
    const adj = ctx.input.adjustment;
    if (!adj || adj.amountPaise === 0) return;
    const reason = adj.reason?.trim();
    if (!reason) throw new BillingError("INVALID_ADJUSTMENT", "An adjustment needs a reason");
    if (!isInt(adj.amountPaise))
      throw new BillingError("INVALID_ADJUSTMENT", "Adjustment must be a whole number of paise");
    const subtotal = ctx.lines.reduce((s, l) => s + l.amountPaise, 0);
    if (subtotal + adj.amountPaise < 0) {
      throw new BillingError("ADJUSTMENT_TOO_LARGE", "The reduction is more than the bill");
    }
    ctx.adjustmentPaise = adj.amountPaise;
    ctx.lines.push({
      lineType: "adjustment",
      description: `Adjustment: ${reason}`,
      quantity: 1,
      unitAmountPaise: adj.amountPaise,
      amountPaise: adj.amountPaise,
      productId: null,
      unitCostPaise: null,
      meta: { reason },
    });
  },
};

/**
 * Step 6: the bill is always paid in whole rupees, rounded up. Any paise left on the total
 * become one "Round off" line (1 to 99 paise), so the bill shows exactly why it went up.
 */
export const roundOff: BillStep = {
  name: "roundOff",
  run(ctx) {
    const total = ctx.lines.reduce((s, l) => s + l.amountPaise, 0);
    const paise = ((total % 100) + 100) % 100;
    if (paise === 0) return;
    const up = 100 - paise;
    ctx.lines.push({
      lineType: "round_off",
      description: "Round off",
      quantity: 1,
      unitAmountPaise: up,
      amountPaise: up,
      productId: null,
      unitCostPaise: null,
      meta: { fromPaise: total, toPaise: total + up },
    });
  },
};

/** Steps in order. Later phases insert steps (discounts, free minutes) into this list. */
export const DEFAULT_STEPS: readonly BillStep[] = [
  normalizeSegments,
  roundTime,
  freeMinutes,
  tableCharge,
  discountsStep,
  itemLines,
  adjustment,
  roundOff,
];

/** Step 7 (always last): totals. Pure: no database, no clock. */
export function computeBill(
  input: BillInput,
  steps: readonly BillStep[] = DEFAULT_STEPS,
): BillResult {
  const now = input.now instanceof Date ? input.now : new Date(input.now);
  const ctx: BillContext = {
    input,
    now,
    groups: [],
    time: null,
    lines: [],
    adjustmentPaise: 0,
    freeMinutePlan: [],
  };
  for (const step of steps) step.run(ctx);

  const sum = (t: string) =>
    ctx.lines.filter((l) => l.lineType === t).reduce((s, l) => s + l.amountPaise, 0);
  const tableChargePaise = sum("table");
  const discountPaise = sum("discount");
  const itemsTotalPaise = sum("item");
  const subtotalPaise = ctx.lines
    .filter((l) => l.lineType !== "adjustment")
    .reduce((s, l) => s + l.amountPaise, 0);
  const totalPaise = subtotalPaise + ctx.adjustmentPaise;

  return {
    engineVersion: ENGINE_VERSION,
    lines: ctx.lines,
    time: ctx.time,
    tableChargePaise,
    discountPaise,
    itemsTotalPaise,
    subtotalPaise,
    adjustmentPaise: ctx.adjustmentPaise,
    totalPaise,
    freeMinutesUsed: ctx.freeMinutePlan.reduce((s, p) => s + p.minutes, 0),
    freeMinutePlan: ctx.freeMinutePlan,
  };
}
