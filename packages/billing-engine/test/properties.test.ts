import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { computeBill, type RoundingRule, type SegmentInput } from "../src/index.js";

const T0 = Date.UTC(2026, 0, 1, 10);
const STEPS = [1, 5, 10, 15, 30];

const segmentsArb = fc
  .array(
    fc.record({
      gapSec: fc.integer({ min: 0, max: 3600 }),
      lenSec: fc.integer({ min: 0, max: 4 * 3600 }),
      rate: fc.integer({ min: 0, max: 100_000 }),
      table: fc.constantFrom("t1", "t2", "t3"),
    }),
    { minLength: 1, maxLength: 5 },
  )
  .map((parts) => {
    let t = T0;
    return parts.map((p): SegmentInput => {
      const start = t + p.gapSec * 1000;
      const end = start + p.lenSec * 1000;
      t = end;
      return {
        tableId: p.table,
        tableName: p.table,
        tableTypeName: "X",
        ratePerHourPaise: p.rate,
        startedAt: new Date(start),
        endedAt: new Date(end),
      };
    });
  });

const roundingArb = fc.record({
  stepMinutes: fc.constantFrom(...STEPS),
  mode: fc.constantFrom("up" as const, "nearest" as const),
  minChargeMinutes: fc.integer({ min: 0, max: 60 }),
});

const itemsArb = fc.array(
  fc.record({
    productId: fc.constantFrom("a", "b", "c"),
    name: fc.constant("thing"),
    quantity: fc.integer({ min: 1, max: 20 }),
    unitPricePaise: fc.integer({ min: 0, max: 50_000 }),
  }),
  { maxLength: 6 },
);

const NOW = new Date(T0 + 48 * 3600 * 1000);

describe("billing engine properties", () => {
  it("total always equals the sum of the lines and is never negative", () => {
    fc.assert(
      fc.property(
        segmentsArb,
        roundingArb,
        itemsArb,
        fc.integer({ min: -50_000, max: 50_000 }),
        (segments, rounding, items, adj) => {
          let b;
          try {
            b = computeBill({
              now: NOW,
              segments,
              rounding,
              items,
              adjustment: adj ? { amountPaise: adj, reason: "r" } : null,
            });
          } catch (e) {
            // The only allowed failure is an adjustment larger than the bill.
            expect((e as { code?: string }).code).toBe("ADJUSTMENT_TOO_LARGE");
            return;
          }
          const sum = b.lines.reduce((s, l) => s + l.amountPaise, 0);
          expect(b.totalPaise).toBe(sum);
          expect(b.subtotalPaise + b.adjustmentPaise).toBe(b.totalPaise);
          expect(b.totalPaise).toBeGreaterThanOrEqual(0);
          for (const l of b.lines) expect(Number.isInteger(l.amountPaise)).toBe(true);
          const billed = b.lines
            .filter((l) => l.lineType === "table")
            .reduce((s, l) => s + (l.meta.billedMinutes as number), 0);
          expect(billed).toBe(b.time?.billedMinutes);
        },
      ),
    );
  });

  it("in 'up' mode the bill is never below the unrounded charge, and a coarser step that is a multiple never lowers it", () => {
    const pairs: [number, number][] = [
      [1, 5],
      [5, 10],
      [5, 15],
      [15, 30],
      [10, 30],
      [1, 30],
    ];
    fc.assert(
      fc.property(
        segmentsArb,
        fc.constantFrom(...pairs),
        fc.integer({ min: 0, max: 60 }),
        (segments, [fine, coarse], min) => {
          const run = (r: RoundingRule) =>
            computeBill({ now: NOW, segments, rounding: r, items: [] });
          const exact = run({ stepMinutes: 1, mode: "up", minChargeMinutes: 0 });
          const a = run({ stepMinutes: fine, mode: "up", minChargeMinutes: min });
          const b = run({ stepMinutes: coarse, mode: "up", minChargeMinutes: min });
          expect(a.time!.billedMinutes).toBeGreaterThanOrEqual(a.time!.actualMinutes);
          expect(b.time!.billedMinutes).toBeGreaterThanOrEqual(a.time!.billedMinutes);
          expect(a.totalPaise).toBeGreaterThanOrEqual(exact.totalPaise);
          expect(b.totalPaise).toBeGreaterThanOrEqual(a.totalPaise);
        },
      ),
    );
  });

  it("playing longer on one table never costs less", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 600 }),
        fc.integer({ min: 0, max: 120 }),
        roundingArb,
        fc.integer({ min: 0, max: 100_000 }),
        (m, extra, rounding, rate) => {
          const run = (minutes: number) =>
            computeBill({
              now: NOW,
              rounding,
              items: [],
              segments: [
                {
                  tableId: "t",
                  tableName: "t",
                  tableTypeName: "X",
                  ratePerHourPaise: rate,
                  startedAt: new Date(T0),
                  endedAt: new Date(T0 + minutes * 60_000),
                },
              ],
            }).totalPaise;
          expect(run(m + extra)).toBeGreaterThanOrEqual(run(m));
        },
      ),
    );
  });
});
