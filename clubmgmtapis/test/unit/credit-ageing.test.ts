import { describe, expect, it } from "vitest";
import {
  ageCredit,
  openLots,
  type AgeingEntry,
} from "../../src/modules/dashboard/credit-ageing.js";
import { addDays, dateList, daysBetween } from "../../src/modules/dashboard/days.js";

const charge = (date: string, paise: number, billId: string | null = null): AgeingEntry => ({
  entryType: "charge",
  deltaPaise: paise,
  billId,
  businessDate: date,
});
const pay = (date: string, paise: number): AgeingEntry => ({
  entryType: "payment",
  deltaPaise: -paise,
  billId: null,
  businessDate: date,
});

describe("first-in-first-out credit ageing", () => {
  it("a part payment clears the oldest charge first; the rest keeps its own date", () => {
    const a = ageCredit(
      [charge("2026-01-01", 50_000), charge("2026-02-01", 30_000), pay("2026-02-10", 60_000)],
      "2026-03-01",
      15,
    );
    // ₹500 (1 Jan) fully cleared, ₹100 of ₹300 (1 Feb) cleared: ₹200 left, dated 1 Feb.
    expect(a.duePaise).toBe(20_000);
    expect(a.oldestUnpaidDate).toBe("2026-02-01");
    expect(a.oldestAgeDays).toBe(28);
    expect(a.overdueDays).toBe(13);
    expect(a.overduePaise).toBe(20_000);
    expect(a.buckets).toEqual({ d0_7: 0, d8_30: 20_000, d31_60: 0, d61: 0 });
  });

  it("splits dues across the four buckets and counts only lots past the limit as overdue", () => {
    const today = "2026-03-31";
    const a = ageCredit(
      [
        charge("2026-01-01", 1_000), // 89 days
        charge("2026-02-15", 2_000), // 44 days
        charge("2026-03-15", 4_000), // 16 days
        charge("2026-03-20", 8_000), // 11 days
        charge("2026-03-28", 16_000), // 3 days
      ],
      today,
      15,
    );
    expect(a.buckets).toEqual({ d0_7: 16_000, d8_30: 12_000, d31_60: 2_000, d61: 1_000 });
    expect(a.overduePaise).toBe(7_000);
    expect(a.duePaise).toBe(31_000);
  });

  it("write-offs and downward adjustments clear the oldest too; upward adjustments are new debts", () => {
    const { lots } = openLots([
      charge("2026-01-01", 10_000),
      charge("2026-01-05", 10_000),
      { entryType: "writeoff", deltaPaise: -10_000, billId: null, businessDate: "2026-02-01" },
      { entryType: "adjustment", deltaPaise: 5_000, billId: null, businessDate: "2026-02-02" },
      { entryType: "adjustment", deltaPaise: -2_000, billId: null, businessDate: "2026-02-03" },
    ]);
    expect(lots.map((l) => [l.businessDate, l.remainingPaise])).toEqual([
      ["2026-01-05", 8_000],
      ["2026-02-02", 5_000],
    ]);
  });

  it("a reversal cancels its own bill's charge, not the oldest one", () => {
    const { lots } = openLots([
      charge("2026-01-01", 10_000, "bill-old"),
      charge("2026-02-01", 7_000, "bill-new"),
      { entryType: "reversal", deltaPaise: -7_000, billId: "bill-new", businessDate: "2026-02-02" },
    ]);
    expect(lots).toEqual([
      {
        businessDate: "2026-01-01",
        remainingPaise: 10_000,
        originalPaise: 10_000,
        billId: "bill-old",
        dateUnknown: false,
      },
    ]);
  });

  it("a reversal whose charge was already partly paid falls back to the oldest", () => {
    // Paid ₹50 (clears bill-a fully, ₹0 of b), then b reversed for ₹100 after ₹30 of b was paid.
    const { lots } = openLots([
      charge("2026-01-01", 5_000, "bill-a"),
      charge("2026-01-02", 10_000, "bill-b"),
      charge("2026-01-03", 4_000, "bill-c"),
      pay("2026-01-04", 8_000), // a cleared, ₹30 of b
      { entryType: "reversal", deltaPaise: -10_000, billId: "bill-b", businessDate: "2026-01-05" },
    ]);
    // b had ₹70 left: cancelled; the other ₹30 of the reversal comes off c (the oldest left).
    expect(lots.map((l) => [l.billId, l.remainingPaise])).toEqual([["bill-c", 1_000]]);
  });

  it("an overpayment is held as an advance and clears the next charge", () => {
    const r = openLots([charge("2026-01-01", 1_000), pay("2026-01-02", 3_000)]);
    expect(r.lots).toEqual([]);
    expect(r.advancePaise).toBe(2_000);
    const later = openLots([
      charge("2026-01-01", 1_000),
      pay("2026-01-02", 3_000),
      charge("2026-01-10", 5_000),
    ]);
    expect(later.lots.map((l) => l.remainingPaise)).toEqual([3_000]);
  });

  it("marks dues from an opening balance with no date", () => {
    const a = ageCredit(
      [
        {
          entryType: "opening",
          deltaPaise: 9_000,
          billId: null,
          businessDate: "2026-03-01",
          dateUnknown: true,
        },
      ],
      "2026-03-05",
      15,
    );
    expect(a.hasUnknownDate).toBe(true);
    expect(a.overduePaise).toBe(0);
  });

  it("the open lots always add up to the ledger balance (random histories)", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    for (let run = 0; run < 300; run++) {
      const entries: AgeingEntry[] = [];
      const bills: string[] = [];
      let d = "2026-01-01";
      for (let i = 0; i < 20; i++) {
        d = addDays(d, Math.floor(rnd() * 5));
        const r = rnd();
        if (r < 0.5) {
          const id = `b${i}`;
          bills.push(id);
          entries.push(charge(d, 100 + Math.floor(rnd() * 10_000), id));
        } else if (r < 0.8) entries.push(pay(d, 100 + Math.floor(rnd() * 8_000)));
        else if (bills.length) {
          entries.push({
            entryType: "reversal",
            deltaPaise: -(100 + Math.floor(rnd() * 5_000)),
            billId: bills[Math.floor(rnd() * bills.length)]!,
            businessDate: d,
          });
        }
      }
      const sum = entries.reduce((s, e) => s + e.deltaPaise, 0);
      const { lots, advancePaise } = openLots(entries);
      const open = lots.reduce((s, l) => s + l.remainingPaise, 0);
      expect(open - advancePaise).toBe(sum);
      expect(open === 0 || advancePaise === 0).toBe(true);
    }
  });
});

describe("business-day arithmetic", () => {
  it("counts days and lists dates across a month end", () => {
    expect(daysBetween("2026-02-27", "2026-03-02")).toBe(3);
    expect(dateList("2026-02-27", "2026-03-02")).toEqual([
      "2026-02-27",
      "2026-02-28",
      "2026-03-01",
      "2026-03-02",
    ]);
  });
});
