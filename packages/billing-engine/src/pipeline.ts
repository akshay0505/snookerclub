import {
  BillingError,
  ROUNDING_STEPS,
  type BillInput,
  type BillLine,
  type BillResult,
  type RoundingRule,
  type TimeSummary,
} from "./types.js";

export const ENGINE_VERSION = "1.0.0";

/** Consecutive segments on the same table at the same rate, billed as one line. */
export interface SegmentGroup {
  tableId: string;
  tableName: string;
  tableTypeName: string;
  ratePerHourPaise: number;
  seconds: number;
  /** Whole minutes from the cumulative split (sums exactly to actualMinutes). */
  actualMinutes: number;
  billedMinutes: number;
  parts: { startedAt: string; endedAt: string; seconds: number }[];
}

export interface BillContext {
  readonly input: BillInput;
  readonly now: Date;
  groups: SegmentGroup[];
  time: TimeSummary | null;
  lines: BillLine[];
  adjustmentPaise: number;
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
          tableTypeName: s.tableTypeName,
          ratePerHourPaise: s.ratePerHourPaise,
          seconds,
          actualMinutes: 0,
          billedMinutes: 0,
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
      const amount = roundDiv(g.billedMinutes * g.ratePerHourPaise, 60);
      const isLast = i === ctx.groups.length - 1;
      ctx.lines.push({
        lineType: "table",
        description: `${g.tableTypeName} · ${g.tableName} · ${g.billedMinutes} min`,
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
          extraMinutes: g.billedMinutes - g.actualMinutes,
          parts: g.parts,
          ...(isLast && ctx.time ? { rounding: ctx.time } : {}),
        },
      });
    });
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

/** Steps in order. Later phases insert steps (discounts, free minutes, wallet) into this list. */
export const DEFAULT_STEPS: readonly BillStep[] = [
  normalizeSegments,
  roundTime,
  tableCharge,
  itemLines,
  adjustment,
];

/** Step 6 (always last): totals. Pure: no database, no clock. */
export function computeBill(
  input: BillInput,
  steps: readonly BillStep[] = DEFAULT_STEPS,
): BillResult {
  const now = input.now instanceof Date ? input.now : new Date(input.now);
  const ctx: BillContext = { input, now, groups: [], time: null, lines: [], adjustmentPaise: 0 };
  for (const step of steps) step.run(ctx);

  const sum = (t: string) =>
    ctx.lines.filter((l) => l.lineType === t).reduce((s, l) => s + l.amountPaise, 0);
  const tableChargePaise = sum("table");
  const itemsTotalPaise = sum("item");
  const subtotalPaise = ctx.lines
    .filter((l) => l.lineType !== "adjustment")
    .reduce((s, l) => s + l.amountPaise, 0);
  return {
    engineVersion: ENGINE_VERSION,
    lines: ctx.lines,
    time: ctx.time,
    tableChargePaise,
    itemsTotalPaise,
    subtotalPaise,
    adjustmentPaise: ctx.adjustmentPaise,
    totalPaise: subtotalPaise + ctx.adjustmentPaise,
  };
}
