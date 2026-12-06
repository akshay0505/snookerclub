import { describe, expect, it } from "vitest";
import {
  computeBill,
  ruleAppliesAt,
  type BillInput,
  type DiscountRule,
  type SegmentInput,
} from "../src/index.js";

// 2026-03-09 is a Monday. India is UTC+5:30 all year.
const ist = (local: string) => new Date(`${local}:00+05:30`);
const IST = "Asia/Kolkata";
const MEDIUM = "tt-medium";
const ROYAL = "tt-royal";

function seg(from: string, to: string | null, opts: Partial<SegmentInput> = {}): SegmentInput {
  return {
    tableId: "t3",
    tableName: "Table 3",
    tableTypeId: MEDIUM,
    tableTypeName: "Medium",
    ratePerHourPaise: 20_000,
    startedAt: ist(from),
    endedAt: to ? ist(to) : null,
    ...opts,
  };
}

let n = 0;
function rule(r: Partial<DiscountRule>): DiscountRule {
  n++;
  return {
    id: `r${n}`,
    name: `Rule ${n}`,
    type: "percent",
    percentBasisPoints: 2_000,
    flatAmountPaise: null,
    overrideRatePerHourPaise: null,
    scope: "all",
    tableTypeId: null,
    tableId: null,
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    startTime: "11:00",
    endTime: "15:00",
    validFrom: null,
    validTo: null,
    isActive: true,
    createdAt: `2026-01-0${Math.min(9, n)}T00:00:00Z`,
    ...r,
  };
}

function bill(segments: SegmentInput[], discounts: DiscountRule[], extra: Partial<BillInput> = {}) {
  return computeBill({
    now: ist("2026-03-10T23:00"),
    segments,
    rounding: { stepMinutes: 1, mode: "up", minChargeMinutes: 0 },
    items: [],
    discounts,
    timeZone: IST,
    ...extra,
  });
}
const discountLine = (b: ReturnType<typeof bill>) => b.lines.find((l) => l.lineType === "discount");

describe("discounts: plan test-case table", () => {
  it("session fully inside a 20% window: 20% of the whole table charge, as its own line", () => {
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], [rule({ name: "Happy Hour" })]);
    expect(b.tableChargePaise).toBe(20_000);
    expect(b.discountPaise).toBe(-4_000);
    expect(b.totalPaise).toBe(16_000);
    expect(discountLine(b)).toMatchObject({
      lineType: "discount",
      description: "Happy Hour: 60 min",
      amountPaise: -4_000,
    });
  });

  it("starts before the window and ends inside: only the overlapping minutes", () => {
    const b = bill([seg("2026-03-09T10:30", "2026-03-09T11:30")], [rule({})]);
    expect(discountLine(b)!.meta.discountedMinutes).toBe(30);
    expect(b.discountPaise).toBe(-2_000);
  });

  it("spans the whole window and beyond: only the window minutes", () => {
    const b = bill(
      [seg("2026-03-09T10:00", "2026-03-09T13:00")],
      [rule({ startTime: "11:00", endTime: "12:00" })],
    );
    expect(discountLine(b)!.meta.discountedMinutes).toBe(60);
    expect(b.discountPaise).toBe(-4_000);
  });

  it("outside the window, or on the wrong day: no discount line", () => {
    expect(
      discountLine(bill([seg("2026-03-09T16:00", "2026-03-09T17:00")], [rule({})])),
    ).toBeUndefined();
    expect(
      discountLine(
        bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], [rule({ daysOfWeek: [0, 6] })]),
      ),
    ).toBeUndefined();
  });

  it("a window crossing midnight uses the day it starts on", () => {
    const night = { startTime: "22:00", endTime: "02:00", daysOfWeek: [1] }; // Monday nights
    // Mon 23:30 → Tue 01:00: all 90 minutes belong to Monday's window.
    expect(
      discountLine(bill([seg("2026-03-09T23:30", "2026-03-10T01:00")], [rule(night)]))!.meta
        .discountedMinutes,
    ).toBe(90);
    // Tue 23:30 → Wed 01:00: Tuesday's window, not Monday's.
    expect(
      discountLine(bill([seg("2026-03-10T23:30", "2026-03-11T01:00")], [rule(night)])),
    ).toBeUndefined();
    // Sun 23:30 → Mon 00:30: Monday 00:00–00:30 belongs to Sunday night's window.
    expect(
      discountLine(bill([seg("2026-03-08T23:30", "2026-03-09T00:30")], [rule(night)])),
    ).toBeUndefined();
    // A Monday-only window still runs past midnight into Tuesday morning: 00:00 → 02:00 counts, 02:00 → 03:00 does not.
    expect(
      discountLine(bill([seg("2026-03-10T00:00", "2026-03-10T03:00")], [rule(night)]))!.meta
        .discountedMinutes,
    ).toBe(120);
  });

  it("two matching rules: the larger saving applies, once, and both are recorded", () => {
    const small = rule({ name: "Ten", percentBasisPoints: 1_000 });
    const big = rule({ name: "Quarter", percentBasisPoints: 2_500 });
    const b = bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], [small, big]);
    expect(b.lines.filter((l) => l.lineType === "discount")).toHaveLength(1);
    expect(discountLine(b)).toMatchObject({ description: "Quarter: 60 min", amountPaise: -5_000 });
    expect(discountLine(b)!.meta.considered).toEqual([
      { id: small.id, name: "Ten", savingPaise: 2_000 },
      { id: big.id, name: "Quarter", savingPaise: 5_000 },
    ]);
  });

  it("equal savings: the earlier created rule wins", () => {
    const first = rule({ name: "First", createdAt: "2025-01-01T00:00:00Z" });
    const second = rule({ name: "Second", createdAt: "2025-06-01T00:00:00Z" });
    expect(
      discountLine(bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], [second, first]))!
        .description,
    ).toContain("First");
  });

  it("a flat discount applies once, and never more than the table charge", () => {
    const flat = (paise: number) =>
      rule({ type: "flat", percentBasisPoints: null, flatAmountPaise: paise, name: "Flat" });
    expect(bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], [flat(5_000)]).discountPaise).toBe(
      -5_000,
    );
    expect(
      discountLine(bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], [flat(5_000)]))!.description,
    ).toBe("Flat");
    expect(bill([seg("2026-03-09T11:00", "2026-03-09T11:30")], [flat(50_000)]).discountPaise).toBe(
      -10_000,
    );
    expect(
      discountLine(bill([seg("2026-03-09T16:00", "2026-03-09T17:00")], [flat(5_000)])),
    ).toBeUndefined();
  });

  it("a rate override prices the overlap minutes at the lower rate", () => {
    const cheap = rule({
      type: "rate_override",
      percentBasisPoints: null,
      overrideRatePerHourPaise: 15_000,
      name: "₹150 hour",
    });
    const b = bill([seg("2026-03-09T10:30", "2026-03-09T12:00")], [cheap]);
    // 60 window minutes: ₹200 → ₹150 saves ₹50.
    expect(b.discountPaise).toBe(-5_000);
    // An override that is not lower saves nothing.
    expect(
      discountLine(
        bill(
          [seg("2026-03-09T11:00", "2026-03-09T12:00")],
          [rule({ ...cheap, id: "x", overrideRatePerHourPaise: 25_000 })],
        ),
      ),
    ).toBeUndefined();
  });

  it("table move across scopes: each segment matched against its own table and type", () => {
    const mediumOnly = rule({ scope: "table_type", tableTypeId: MEDIUM });
    const segments = [
      seg("2026-03-09T11:00", "2026-03-09T11:30", {
        tableId: "t1",
        tableName: "Table 1",
        tableTypeId: ROYAL,
        tableTypeName: "Royal",
        ratePerHourPaise: 30_000,
      }),
      seg("2026-03-09T11:30", "2026-03-09T12:00"),
    ];
    const b = bill(segments, [mediumOnly]);
    expect(discountLine(b)!.meta.discountedMinutes).toBe(30);
    expect(b.discountPaise).toBe(-2_000); // 30 min × ₹200/h × 20%
    expect(bill(segments, [rule({ scope: "table", tableId: "t1" })]).discountPaise).toBe(-3_000); // 30 min × ₹300/h × 20%
  });

  it("rounding extra minutes are discounted only if they fall inside the window", () => {
    const rounding = { stepMinutes: 15, mode: "up" as const, minChargeMinutes: 0 };
    // 11:00 → 12:01 = 61 min, billed 75. The window ends at 12:00, so only 60 minutes qualify.
    const a = bill([seg("2026-03-09T11:00", "2026-03-09T12:01")], [rule({ endTime: "12:00" })], {
      rounding,
    });
    expect(discountLine(a)!.meta.discountedMinutes).toBe(60);
    // 10:40 → 11:41 = 61 min, billed 75: the 14 extra minutes (11:41 → 11:55) are inside an 11–13 window.
    const b = bill([seg("2026-03-09T10:40", "2026-03-09T11:41")], [rule({ endTime: "13:00" })], {
      rounding,
    });
    expect(discountLine(b)!.meta.discountedMinutes).toBe(41 + 14);
  });

  it("paused time is never discounted (it is never billed)", () => {
    const b = bill(
      [seg("2026-03-09T11:00", "2026-03-09T11:30"), seg("2026-03-09T12:00", "2026-03-09T12:30")],
      [rule({})],
    );
    expect(discountLine(b)!.meta.discountedMinutes).toBe(60);
  });

  it("ignores rules that have expired, have not started, or are inactive", () => {
    const s = [seg("2026-03-09T11:00", "2026-03-09T12:00")];
    expect(discountLine(bill(s, [rule({ validTo: "2026-03-08" })]))).toBeUndefined();
    expect(discountLine(bill(s, [rule({ validFrom: "2026-03-10" })]))).toBeUndefined();
    expect(discountLine(bill(s, [rule({ isActive: false })]))).toBeUndefined();
    expect(
      discountLine(bill(s, [rule({ validFrom: "2026-03-09", validTo: "2026-03-09" })])),
    ).toBeDefined();
  });

  it("works in a time zone with daylight saving (New York, 8 March 2026: 02:00 jumps to 03:00)", () => {
    // 06:30Z = 01:30 EST, 08:30Z = 04:30 EDT: 120 real minutes; local 01:30–02:00 and 03:00–04:30.
    // A 01:00–04:00 window covers 30 + 60 = 90 of them.
    const s: SegmentInput = {
      ...seg("2026-03-09T11:00", "2026-03-09T12:00"),
      startedAt: new Date("2026-03-08T06:30:00Z"),
      endedAt: new Date("2026-03-08T08:30:00Z"),
    };
    const b = bill([s], [rule({ startTime: "01:00", endTime: "04:00", daysOfWeek: [0] })], {
      timeZone: "America/New_York",
    });
    expect(discountLine(b)!.meta.discountedMinutes).toBe(90);
    expect(b.discountPaise).toBe(-6_000);
  });

  it("the admin adjustment applies after the discount", () => {
    const s = [seg("2026-03-09T11:00", "2026-03-09T12:00")];
    const b = bill(s, [rule({})], { adjustment: { amountPaise: -1_000, reason: "Regular" } });
    expect(b.lines.map((l) => l.lineType)).toEqual(["table", "discount", "adjustment"]);
    expect(b.totalPaise).toBe(15_000);
    expect(() =>
      bill(s, [rule({})], { adjustment: { amountPaise: -16_001, reason: "too much" } }),
    ).toThrow(/more than the bill/);
  });

  it("discounts table time only, never items", () => {
    const b = bill(
      [seg("2026-03-09T11:00", "2026-03-09T12:00")],
      [rule({ percentBasisPoints: 10_000 })],
      {
        items: [{ productId: "p", name: "Water", quantity: 1, unitPricePaise: 2_000 }],
      },
    );
    expect(b.totalPaise).toBe(2_000);
  });

  it("keeps a full snapshot of the rule on the line", () => {
    const r = rule({ name: "Snap" });
    expect(
      discountLine(bill([seg("2026-03-09T11:00", "2026-03-09T12:00")], [r]))!.meta.rule,
    ).toEqual(r);
  });
});

describe("discounts: regression", () => {
  it("with no rules the result is exactly the Phase 1 result", () => {
    const s = [seg("2026-03-09T11:00", "2026-03-09T12:07")];
    const base = computeBill({
      now: ist("2026-03-10T00:00"),
      segments: s,
      rounding: { stepMinutes: 15, mode: "up", minChargeMinutes: 30 },
      items: [],
    });
    const none = computeBill({
      now: ist("2026-03-10T00:00"),
      segments: s,
      rounding: { stepMinutes: 15, mode: "up", minChargeMinutes: 30 },
      items: [],
      discounts: [],
      timeZone: IST,
    });
    expect(none.lines).toEqual(base.lines);
    expect(none.totalPaise).toBe(base.totalPaise);
    expect(none.discountPaise).toBe(0);
  });
});

describe("ruleAppliesAt", () => {
  it("answers 'is this offer running now on this table'", () => {
    const r = rule({
      scope: "table_type",
      tableTypeId: MEDIUM,
      startTime: "22:00",
      endTime: "02:00",
      daysOfWeek: [1],
    });
    const medium = { tableId: "t3", tableTypeId: MEDIUM };
    expect(ruleAppliesAt(r, ist("2026-03-09T23:00"), IST, medium)).toBe(true);
    expect(ruleAppliesAt(r, ist("2026-03-10T01:59"), IST, medium)).toBe(true);
    expect(ruleAppliesAt(r, ist("2026-03-10T02:00"), IST, medium)).toBe(false);
    expect(
      ruleAppliesAt(r, ist("2026-03-09T23:00"), IST, { tableId: "t1", tableTypeId: ROYAL }),
    ).toBe(false);
  });
});

describe("whole-day rules", () => {
  it("00:00 to 24:00 covers every minute of the day, including the last one before midnight", () => {
    const allDay = rule({ name: "All day", startTime: "00:00", endTime: "24:00", daysOfWeek: [1] });
    expect(
      discountLine(bill([seg("2026-03-09T23:00", "2026-03-10T00:00")], [allDay]))!.meta
        .discountedMinutes,
    ).toBe(60);
    expect(
      discountLine(bill([seg("2026-03-09T00:00", "2026-03-09T01:00")], [allDay]))!.meta
        .discountedMinutes,
    ).toBe(60);
    // Tuesday is not covered by a Monday-only whole-day rule.
    expect(
      discountLine(bill([seg("2026-03-09T23:30", "2026-03-10T00:30")], [allDay]))!.meta
        .discountedMinutes,
    ).toBe(30);
    expect(
      ruleAppliesAt(allDay, ist("2026-03-09T23:59"), IST, { tableId: "t3", tableTypeId: MEDIUM }),
    ).toBe(true);
    expect(
      ruleAppliesAt(allDay, ist("2026-03-10T00:00"), IST, { tableId: "t3", tableTypeId: MEDIUM }),
    ).toBe(false);
  });
});
