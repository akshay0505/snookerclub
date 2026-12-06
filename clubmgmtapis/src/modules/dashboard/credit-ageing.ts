import { daysBetween } from "./days.js";

/**
 * First-in-first-out credit ageing (docs/phase-6 section 4).
 *
 * Every amount that raises a customer's dues (opening balance, credit charge, an upward
 * adjustment) is a "lot" dated with its business date. Every amount that lowers them
 * (payment, write-off, downward adjustment) clears the oldest lots first. A reversal of a
 * bill first clears that bill's own charge, then falls back to first-in-first-out.
 * Money paid beyond what is owed is held as an advance and clears the next charges.
 *
 * Pure: give it one customer's ledger rows in the order they were written.
 */
export interface AgeingEntry {
  entryType: "opening" | "charge" | "payment" | "adjustment" | "writeoff" | "reversal";
  deltaPaise: number;
  billId: string | null;
  businessDate: string;
  /** Opening balance imported without a `since` date: its age is not really known. */
  dateUnknown?: boolean;
}

export interface OpenLot {
  businessDate: string;
  remainingPaise: number;
  originalPaise: number;
  billId: string | null;
  dateUnknown: boolean;
}

export const AGEING_BUCKETS = [
  { key: "d0_7", label: "0–7 days", min: 0, max: 7 },
  { key: "d8_30", label: "8–30 days", min: 8, max: 30 },
  { key: "d31_60", label: "31–60 days", min: 31, max: 60 },
  { key: "d61", label: "Over 60 days", min: 61, max: Infinity },
] as const;
export type BucketKey = (typeof AGEING_BUCKETS)[number]["key"];

export function bucketOf(ageDays: number): BucketKey {
  return AGEING_BUCKETS.find((b) => ageDays >= b.min && ageDays <= b.max)!.key;
}

/** The lots still unpaid after applying every entry; their sum is max(due, 0). */
export function openLots(entries: AgeingEntry[]): { lots: OpenLot[]; advancePaise: number } {
  const lots: OpenLot[] = [];
  let advance = 0;

  const clearFifo = (amount: number) => {
    for (const lot of lots) {
      if (amount <= 0) break;
      const take = Math.min(lot.remainingPaise, amount);
      lot.remainingPaise -= take;
      amount -= take;
    }
    return amount;
  };

  for (const e of entries) {
    if (e.deltaPaise > 0) {
      const fromAdvance = Math.min(advance, e.deltaPaise);
      advance -= fromAdvance;
      lots.push({
        businessDate: e.businessDate,
        remainingPaise: e.deltaPaise - fromAdvance,
        originalPaise: e.deltaPaise,
        billId: e.billId,
        dateUnknown: !!e.dateUnknown,
      });
      continue;
    }
    let amount = -e.deltaPaise;
    if (e.entryType === "reversal" && e.billId) {
      for (const lot of lots) {
        if (amount <= 0) break;
        if (lot.billId !== e.billId) continue;
        const take = Math.min(lot.remainingPaise, amount);
        lot.remainingPaise -= take;
        amount -= take;
      }
    }
    advance += clearFifo(amount);
  }
  return { lots: lots.filter((l) => l.remainingPaise > 0), advancePaise: advance };
}

export interface Ageing {
  duePaise: number;
  overduePaise: number;
  oldestUnpaidDate: string | null;
  /** Age in days of the oldest unpaid lot (0 when nothing is owed). */
  oldestAgeDays: number;
  /** Days past the overdue limit of the oldest unpaid lot (0 = nothing overdue). */
  overdueDays: number;
  buckets: Record<BucketKey, number>;
  /** Part of the dues comes from an opening balance with no known date. */
  hasUnknownDate: boolean;
  lots: OpenLot[];
}

export function emptyBuckets(): Record<BucketKey, number> {
  return { d0_7: 0, d8_30: 0, d31_60: 0, d61: 0 };
}

export function ageCredit(entries: AgeingEntry[], today: string, overdueAfterDays: number): Ageing {
  const { lots } = openLots(entries);
  const buckets = emptyBuckets();
  let due = 0;
  let overdue = 0;
  for (const lot of lots) {
    const age = Math.max(0, daysBetween(lot.businessDate, today));
    buckets[bucketOf(age)] += lot.remainingPaise;
    due += lot.remainingPaise;
    if (age > overdueAfterDays) overdue += lot.remainingPaise;
  }
  const oldest = lots.reduce<OpenLot | null>(
    (o, l) => (!o || l.businessDate < o.businessDate ? l : o),
    null,
  );
  const oldestAgeDays = oldest ? Math.max(0, daysBetween(oldest.businessDate, today)) : 0;
  return {
    duePaise: due,
    overduePaise: overdue,
    oldestUnpaidDate: oldest?.businessDate ?? null,
    oldestAgeDays,
    overdueDays: Math.max(0, oldestAgeDays - overdueAfterDays),
    buckets,
    hasUnknownDate: lots.some((l) => l.dateUnknown),
    lots,
  };
}
