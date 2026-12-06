import { describe, expect, it } from "vitest";
import {
  computeBill,
  type BillInput,
  type DiscountRule,
  type FreeMinuteLot,
  type SegmentInput,
} from "../src/index.js";

const ist = (local: string) => new Date(`${local}:00+05:30`);
const MEDIUM = "tt-medium";
const ROYAL = "tt-royal";

function seg(from: string, to: string, opts: Partial<SegmentInput> = {}): SegmentInput {
  return {
    tableId: "t3",
    tableName: "Table 3",
    tableTypeId: MEDIUM,
    tableTypeName: "Medium",
    ratePerHourPaise: 20_000,
    startedAt: ist(from),
    endedAt: ist(to),
    ...opts,
  };
}
const royal = (from: string, to: string) =>
  seg(from, to, {
    tableId: "t1",
    tableName: "Table 1",
    tableTypeId: ROYAL,
    tableTypeName: "Royal",
    ratePerHourPaise: 30_000,
  });

let n = 0;
function lot(minutes: number, opts: Partial<FreeMinuteLot> = {}): FreeMinuteLot {
  n++;
  return {
    id: `lot${n}`,
    tableTypeId: null,
    minutesRemaining: minutes,
    expiresAt: null,
    createdAt: `2026-01-${String(n).padStart(2, "0")}T00:00:00Z`,
    ...opts,
  };
}

function bill(segments: SegmentInput[], extra: Partial<BillInput> = {}) {
  return computeBill({
    now: ist("2026-03-09T23:00"),
    segments,
    rounding: { stepMinutes: 1, mode: "up", minChargeMinutes: 0 },
    items: [],
    timeZone: "Asia/Kolkata",
    ...extra,
  });
}
const freeLine = (b: ReturnType<typeof bill>) => b.lines.find((l) => l.lineType === "free_minutes");

describe("free minutes: plan test-case table", () => {
  it("45 min session with 60 free minutes: ₹0 charge, 15 minutes left in the lot", () => {
    const l = lot(60);
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T11:45")], { freeMinuteLots: [l] });
    expect(b.totalPaise).toBe(0);
    expect(b.freeMinutesUsed).toBe(45);
    expect(b.freeMinutePlan).toEqual([{ lotId: l.id, minutes: 45 }]);
    expect(freeLine(b)).toMatchObject({
      lineType: "free_minutes",
      description: "Membership: 45 min",
      amountPaise: 0,
    });
    expect(b.lines[0]).toMatchObject({
      description: "Medium · Table 3 · 45 min (45 from membership)",
      amountPaise: 0,
    });
  });

  it("90 min session with 30 free minutes: 60 minutes charged at the rate", () => {
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T12:30")], { freeMinuteLots: [lot(30)] });
    expect(b.tableChargePaise).toBe(20_000);
    expect(b.lines[0]!.meta).toMatchObject({ billedMinutes: 90, freeMinutes: 30, paidMinutes: 60 });
  });

  it("a Medium lot is not used on a Royal segment", () => {
    const b = bill([royal("2026-03-09T11:00", "2026-03-09T12:00")], {
      freeMinuteLots: [lot(60, { tableTypeId: MEDIUM })],
    });
    expect(b.tableChargePaise).toBe(30_000);
    expect(b.freeMinutesUsed).toBe(0);
    expect(freeLine(b)).toBeUndefined();
  });

  it("an any-table lot is used across both segments, in order", () => {
    const l = lot(50);
    const b = bill(
      [royal("2026-03-09T11:00", "2026-03-09T11:30"), seg("2026-03-09T11:30", "2026-03-09T12:30")],
      { freeMinuteLots: [l] },
    );
    // Royal 30 free, then Medium 20 free + 40 paid.
    expect(
      b.lines
        .filter((x) => x.lineType === "table")
        .map((x) => [x.meta.freeMinutes, x.meta.paidMinutes, x.amountPaise]),
    ).toEqual([
      [30, 0, 0],
      [20, 40, 13_333],
    ]);
    expect(b.freeMinutePlan).toEqual([{ lotId: l.id, minutes: 50 }]);
  });

  it("with two lots the one expiring first is used first; then the older one", () => {
    const later = lot(30, { expiresAt: "2026-06-01T00:00:00Z" });
    const sooner = lot(30, { expiresAt: "2026-04-01T00:00:00Z" });
    const never = lot(30, { expiresAt: null });
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T12:10")], {
      freeMinuteLots: [never, later, sooner],
    });
    expect(b.freeMinutePlan).toEqual([
      { lotId: sooner.id, minutes: 30 },
      { lotId: later.id, minutes: 30 },
      { lotId: never.id, minutes: 10 },
    ]);
  });

  it("a lot that expired an hour ago is not used", () => {
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], {
      now: ist("2026-03-09T12:00"),
      freeMinuteLots: [lot(60, { expiresAt: ist("2026-03-09T11:00").toISOString() })],
    });
    expect(b.freeMinutesUsed).toBe(0);
    expect(b.tableChargePaise).toBe(20_000);
  });

  it("rounds the whole session first, then deducts free minutes", () => {
    // 61 min → 75 billed (step 15 up); 30 free → 45 paid.
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T12:01")], {
      rounding: { stepMinutes: 15, mode: "up", minChargeMinutes: 0 },
      freeMinuteLots: [lot(30)],
    });
    expect(b.lines[0]!.meta).toMatchObject({ billedMinutes: 75, freeMinutes: 30, paidMinutes: 45 });
    expect(b.tableChargePaise).toBe(15_000);
  });

  it("a discount applies only to paid minutes", () => {
    const happy: DiscountRule = {
      id: "d",
      name: "HAPPY",
      type: "percent",
      percentBasisPoints: 5_000,
      flatAmountPaise: null,
      overrideRatePerHourPaise: null,
      scope: "all",
      tableTypeId: null,
      tableId: null,
      daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
      startTime: "00:00",
      endTime: "24:00",
      validFrom: null,
      validTo: null,
      isActive: true,
      createdAt: "2026-01-01",
    };
    // 60 min, 20 free → 40 paid = ₹133.33; 50% off those 40 minutes = ₹66.67.
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], {
      freeMinuteLots: [lot(20)],
      discounts: [happy],
    });
    const d = b.lines.find((x) => x.lineType === "discount")!;
    expect(d.meta.discountedMinutes).toBe(40);
    expect(d.amountPaise).toBe(-6_667);
    expect(b.totalPaise).toBe(6_700); // 133.33 − 66.67 = ₹66.66, rounded up
  });

  it("free minutes never touch items", () => {
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T11:30")], {
      freeMinuteLots: [lot(600)],
      items: [{ productId: "p", name: "Water", quantity: 2, unitPricePaise: 2_000 }],
    });
    expect(b.totalPaise).toBe(4_000);
    expect(b.freeMinutesUsed).toBe(30);
  });

  it("with no lots, bills exactly as before", () => {
    const s = [seg("2026-03-09T11:00", "2026-03-09T12:07")];
    const a = computeBill({
      now: ist("2026-03-10T00:00"),
      segments: s,
      rounding: { stepMinutes: 15, mode: "up", minChargeMinutes: 30 },
      items: [],
    });
    const b = computeBill({
      now: ist("2026-03-10T00:00"),
      segments: s,
      rounding: { stepMinutes: 15, mode: "up", minChargeMinutes: 30 },
      items: [],
      freeMinuteLots: [],
    });
    expect(b.lines).toEqual(a.lines);
    expect(b.freeMinutesUsed).toBe(0);
  });
});
