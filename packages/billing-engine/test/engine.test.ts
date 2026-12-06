import { describe, expect, it } from "vitest";
import {
  BillingError,
  computeBill,
  type BillInput,
  type RoundingRule,
  type SegmentInput,
} from "../src/index.js";

const tableLines = (b: { lines: { lineType: string; meta: Record<string, unknown> }[] }) =>
  b.lines.filter((l) => l.lineType === "table");

const T0 = new Date("2026-03-10T14:00:00Z");
const at = (min: number, sec = 0) => new Date(T0.getTime() + min * 60_000 + sec * 1000);
const R = (
  stepMinutes: number,
  mode: "up" | "nearest" = "up",
  minChargeMinutes = 0,
): RoundingRule => ({ stepMinutes, mode, minChargeMinutes });

function seg(
  fromMin: number,
  toMin: number | null,
  ratePerHourPaise = 30_000,
  table = "t1",
  type = "Royal",
): SegmentInput {
  return {
    tableId: table,
    tableName: `Table ${table}`,
    tableTypeName: type,
    ratePerHourPaise,
    startedAt: at(fromMin),
    endedAt: toMin === null ? null : at(toMin),
  };
}

function bill(p: Partial<BillInput> & { segments?: SegmentInput[] }) {
  return computeBill({ now: at(600), segments: [], rounding: R(1), items: [], ...p });
}

describe("billing engine: plan test-case table", () => {
  it("60 min, step 15, up, ₹300/h → ₹300", () => {
    const b = bill({ segments: [seg(0, 60)], rounding: R(15) });
    expect(b.time?.billedMinutes).toBe(60);
    expect(b.totalPaise).toBe(30_000);
  });

  it("61 min, step 15, up → 75 min, ₹375", () => {
    const b = bill({ segments: [seg(0, 61)], rounding: R(15) });
    expect(b.time?.billedMinutes).toBe(75);
    expect(b.totalPaise).toBe(37_500);
  });

  it("61 min, step 15, nearest → 60 min, ₹300", () => {
    const b = bill({ segments: [seg(0, 61)], rounding: R(15, "nearest") });
    expect(b.time?.billedMinutes).toBe(60);
    expect(b.totalPaise).toBe(30_000);
  });

  it("nearest rounds a half step up", () => {
    expect(bill({ segments: [seg(0, 65)], rounding: R(10, "nearest") }).time?.billedMinutes).toBe(
      70,
    );
    expect(bill({ segments: [seg(0, 64)], rounding: R(10, "nearest") }).time?.billedMinutes).toBe(
      60,
    );
  });

  it("10 min with a 30 min minimum → 30 min", () => {
    const b = bill({ segments: [seg(0, 10)], rounding: R(15, "up", 30) });
    expect(b.time).toMatchObject({
      actualMinutes: 10,
      roundedMinutes: 15,
      billedMinutes: 30,
      minChargeApplied: true,
    });
    expect(b.totalPaise).toBe(15_000);
  });

  it("95 min, step 15 → 105 min", () => {
    const b = bill({ segments: [seg(0, 95)], rounding: R(15) });
    expect(b.time?.billedMinutes).toBe(105);
    expect(b.totalPaise).toBe(52_500);
  });

  it("1 min, step 1 → rate/60 rounded to the nearest paisa on the table line", () => {
    const table = (r: number) =>
      bill({ segments: [seg(0, 1, r)], rounding: R(1) }).lines.find((l) => l.lineType === "table")!
        .amountPaise;
    // ₹250/h = 25000 paise/h → 416.67 paise per minute → 417
    expect(table(25_000)).toBe(417);
    // ₹200/h → exactly 333.33 → 333
    expect(table(20_000)).toBe(333);
    // exact half rounds up: 30 paise/h → 0.5 paise per minute → 1
    expect(table(30)).toBe(1);
  });

  it("the total is always rounded up to a whole rupee with a Round off line", () => {
    const b = bill({ segments: [seg(0, 1, 25_000)], rounding: R(1) });
    expect(b.totalPaise).toBe(500);
    expect(b.lines.at(-1)).toMatchObject({
      lineType: "round_off",
      description: "Round off",
      amountPaise: 83,
      meta: { fromPaise: 417, toPaise: 500 },
    });
    // Already whole rupees: no line.
    const whole = bill({ segments: [seg(0, 60, 20_000)], rounding: R(15) });
    expect(whole.totalPaise).toBe(20_000);
    expect(whole.lines.some((l) => l.lineType === "round_off")).toBe(false);
    // Rounding happens after an adjustment, and is part of the subtotal.
    const adj = bill({
      segments: [seg(0, 60, 20_000)],
      rounding: R(15),
      adjustment: { amountPaise: -2_050, reason: "Regular" },
    });
    expect(adj.totalPaise).toBe(18_000);
    expect(adj.totalPaise).toBe(adj.subtotalPaise + adj.adjustmentPaise);
  });

  it("a partial minute is not counted (59 s grace)", () => {
    const s: SegmentInput = { ...seg(0, 0), endedAt: at(60, 59) };
    expect(bill({ segments: [s], rounding: R(1) }).time).toMatchObject({
      actualSeconds: 3659,
      actualMinutes: 60,
      billedMinutes: 60,
    });
  });

  it("paused 20 min inside a 90 min stay → 70 min", () => {
    const b = bill({ segments: [seg(0, 30), seg(50, 90)], rounding: R(1) });
    expect(b.time?.billedMinutes).toBe(70);
    expect(b.totalPaise).toBe(35_000);
    // Same table and rate: one table line, both parts kept in meta.
    const lines = b.lines.filter((l) => l.lineType === "table");
    expect(lines).toHaveLength(1);
    expect((lines[0]!.meta.parts as unknown[]).length).toBe(2);
  });

  it("move Medium → Royal after 40 min: two lines at two rates, rounding extra on the last", () => {
    const b = bill({
      segments: [seg(0, 40, 20_000, "t3", "Medium"), seg(40, 101, 30_000, "t1", "Royal")],
      rounding: R(15),
    });
    // 101 min → 105 billed; the 4 extra minutes go to the Royal segment (61 → 65).
    const [medium, royal] = b.lines;
    expect(medium!.meta).toMatchObject({
      billedMinutes: 40,
      ratePerHourPaise: 20_000,
      extraMinutes: 0,
    });
    expect(royal!.meta).toMatchObject({
      billedMinutes: 65,
      ratePerHourPaise: 30_000,
      extraMinutes: 4,
    });
    expect(medium!.amountPaise).toBe(13_333); // 40 × 200/60 = 133.333 → ₹133.33
    expect(royal!.amountPaise).toBe(32_500);
    expect(b.totalPaise).toBe(45_900); // ₹458.33 rounded up
  });

  it("rounding down with nearest takes minutes back from the last segment first", () => {
    const b = bill({
      segments: [seg(0, 55, 20_000, "t3", "Medium"), seg(55, 67, 30_000, "t1", "Royal")],
      rounding: R(15, "nearest"),
    });
    // 67 → 60: Royal 12 → 5
    expect(tableLines(b).map((l) => l.meta.billedMinutes)).toEqual([55, 5]);
  });

  it("rounding down larger than the last segment spills into earlier segments, never negative", () => {
    const b = bill({
      segments: [seg(0, 60, 20_000, "t3", "Medium"), seg(60, 62, 30_000, "t1", "Royal")],
      rounding: R(30, "nearest"),
    });
    // 62 → 60: Royal 2 → 0
    expect(tableLines(b).map((l) => l.meta.billedMinutes)).toEqual([60, 0]);
    const c = bill({
      segments: [
        seg(0, 50, 20_000, "t3", "Medium"),
        seg(50, 52, 30_000, "t1", "Royal"),
        seg(52, 74, 20_000, "t3", "Medium"),
      ],
      rounding: R(30, "nearest"),
    });
    // 74 → 60: take 14 from the last (22 → 8)
    expect(tableLines(c).map((l) => l.meta.billedMinutes)).toEqual([50, 2, 8]);
  });

  it("session crossing midnight counts minutes across the date change", () => {
    const start = new Date("2026-03-10T18:00:00Z"); // 23:30 IST
    const end = new Date("2026-03-10T19:15:00Z"); // 00:45 IST next day
    const b = computeBill({
      now: end,
      segments: [
        {
          tableId: "t1",
          tableName: "T1",
          tableTypeName: "Royal",
          ratePerHourPaise: 30_000,
          startedAt: start,
          endedAt: end,
        },
      ],
      rounding: R(15),
      items: [],
    });
    expect(b.time?.billedMinutes).toBe(75);
  });

  it("a running segment is clipped to `now`", () => {
    const b = computeBill({ now: at(45, 30), segments: [seg(0, null)], rounding: R(1), items: [] });
    expect(b.time?.actualMinutes).toBe(45);
  });

  it("uses the rate snapshot on each segment, not today's rate", () => {
    // The engine never looks up rates; whatever was snapshotted is used.
    expect(bill({ segments: [seg(0, 60, 25_000)], rounding: R(1) }).totalPaise).toBe(25_000);
  });

  it("items only (counter sale) → items total, no table line", () => {
    const b = bill({
      segments: [],
      rounding: null,
      items: [
        {
          productId: "p1",
          name: "Water",
          quantity: 2,
          unitPricePaise: 2_000,
          unitCostPaise: 1_200,
        },
        { productId: "p2", name: "Cola", quantity: 1, unitPricePaise: 4_000 },
      ],
    });
    expect(b.time).toBeNull();
    expect(b.lines.map((l) => l.lineType)).toEqual(["item", "item"]);
    expect(b.totalPaise).toBe(8_000);
    expect(b.lines[0]).toMatchObject({
      quantity: 2,
      unitAmountPaise: 2_000,
      amountPaise: 4_000,
      unitCostPaise: 1_200,
    });
  });

  it("the same product added twice becomes one line", () => {
    const b = bill({
      items: [
        { productId: "p1", name: "Water", quantity: 1, unitPricePaise: 2_000 },
        { productId: "p1", name: "Water", quantity: 2, unitPricePaise: 2_000 },
      ],
    });
    expect(b.lines).toHaveLength(1);
    expect(b.lines[0]).toMatchObject({ quantity: 3, amountPaise: 6_000 });
  });

  it("zero minutes: bills the minimum charge when one is set, otherwise a ₹0 table line", () => {
    const withMin = bill({ segments: [seg(0, 0)], rounding: R(15, "up", 30) });
    expect(withMin.time?.billedMinutes).toBe(30);
    expect(withMin.totalPaise).toBe(15_000);
    const noMin = bill({ segments: [seg(0, 0)], rounding: R(15, "up", 0) });
    expect(noMin.time?.billedMinutes).toBe(0);
    expect(noMin.lines).toHaveLength(1);
    expect(noMin.totalPaise).toBe(0);
  });

  it("applies a manual adjustment and rejects one that would make the total negative", () => {
    const b = bill({
      segments: [seg(0, 60)],
      rounding: R(1),
      adjustment: { amountPaise: -5_000, reason: "Regular" },
    });
    expect(b).toMatchObject({ subtotalPaise: 30_000, adjustmentPaise: -5_000, totalPaise: 25_000 });
    expect(b.lines.at(-1)).toMatchObject({
      lineType: "adjustment",
      amountPaise: -5_000,
      description: "Adjustment: Regular",
    });

    expect(() =>
      bill({ segments: [seg(0, 60)], adjustment: { amountPaise: -30_001, reason: "x" } }),
    ).toThrow(BillingError);
    expect(() =>
      bill({ segments: [seg(0, 60)], adjustment: { amountPaise: -30_001, reason: "x" } }),
    ).toThrow(/more than the bill/);
    expect(
      bill({ segments: [seg(0, 60)], adjustment: { amountPaise: -30_000, reason: "Free game" } })
        .totalPaise,
    ).toBe(0);
  });

  it("rejects an adjustment without a reason, bad rounding and bad items", () => {
    expect(() => bill({ adjustment: { amountPaise: 100, reason: " " } })).toThrow(/reason/);
    expect(() => bill({ segments: [seg(0, 10)], rounding: R(7) })).toThrow(/rounding/i);
    expect(() =>
      bill({ items: [{ productId: "p", name: "x", quantity: 0, unitPricePaise: 10 }] }),
    ).toThrow(/quantity/i);
    expect(() =>
      bill({ items: [{ productId: "p", name: "x", quantity: 1, unitPricePaise: 1.5 }] }),
    ).toThrow(/price/i);
  });

  it("explains rounding on the last table line", () => {
    const b = bill({ segments: [seg(0, 61)], rounding: R(15, "up", 30) });
    expect(b.lines[0]!.meta.rounding).toMatchObject({
      actualMinutes: 61,
      roundedMinutes: 75,
      billedMinutes: 75,
      stepMinutes: 15,
      mode: "up",
      minChargeMinutes: 30,
    });
  });

  it("reports an engine version", () => {
    expect(bill({}).engineVersion).toMatch(/^\d+\.\d+\.\d+$/);
  });
});
