import { sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { num, rows } from "./context.js";

/**
 * Revenue (earned) per business date, from paid bills only: a reopened bill is reversed and
 * drops out; the corrected bill counts on its own date. Table = table time after discounts
 * and membership minutes; items = products; membership = plans sold (recharge bills);
 * adjustments = manual changes on bills plus the round-off to whole rupees. Every bill's lines add up to its total.
 */
export interface RevenueDay {
  date: string;
  tablePaise: number;
  itemPaise: number;
  membershipPaise: number;
  adjustmentPaise: number;
  totalPaise: number;
  bills: number;
}

export async function revenueByDay(
  db: Executor,
  from: string,
  to: string,
  /** Only bills closed by this instant (for "same time of day" comparisons). */
  closedBefore?: Date,
): Promise<Map<string, RevenueDay>> {
  const cut = closedBefore ? sql`and b.closed_at <= ${closedBefore.toISOString()}` : sql``;
  const r = await rows<Record<string, string | number>>(
    db,
    sql`select b.business_date::text as date,
          coalesce(sum(l.amount_paise) filter (where l.line_type in ('table', 'discount', 'free_minutes')), 0) as table_paise,
          coalesce(sum(l.amount_paise) filter (where l.line_type = 'item'), 0) as item_paise,
          coalesce(sum(l.amount_paise) filter (where l.line_type = 'recharge'), 0) as membership_paise,
          coalesce(sum(l.amount_paise) filter (where l.line_type in ('adjustment', 'round_off')), 0) as adjustment_paise,
          count(distinct b.id) as bills
        from bills b join bill_lines l on l.bill_id = b.id
        where b.status = 'paid' and b.business_date between ${from} and ${to} ${cut}
        group by b.business_date`,
  );
  const out = new Map<string, RevenueDay>();
  for (const x of r) {
    const d: RevenueDay = {
      date: String(x.date),
      tablePaise: num(x.table_paise),
      itemPaise: num(x.item_paise),
      membershipPaise: num(x.membership_paise),
      adjustmentPaise: num(x.adjustment_paise),
      totalPaise: 0,
      bills: num(x.bills),
    };
    d.totalPaise = d.tablePaise + d.itemPaise + d.membershipPaise + d.adjustmentPaise;
    out.set(d.date, d);
  }
  return out;
}

export function emptyRevenue(date: string): RevenueDay {
  return {
    date,
    tablePaise: 0,
    itemPaise: 0,
    membershipPaise: 0,
    adjustmentPaise: 0,
    totalPaise: 0,
    bills: 0,
  };
}

/**
 * Money received per business date and method: bill payments (cash, UPI) and credit
 * settlements (cash, UPI). Credit on a bill is not money received.
 */
export interface ReceivedDay {
  date: string;
  cashPaise: number;
  upiPaise: number;
  /** The part of cash and UPI that came from settling credit. */
  settlementCashPaise: number;
  settlementUpiPaise: number;
  /** Sold on credit (not received). */
  creditPaise: number;
}

export async function receivedByDay(
  db: Executor,
  from: string,
  to: string,
): Promise<Map<string, ReceivedDay>> {
  const pays = await rows<{ date: string; method: string; amount: string }>(
    db,
    sql`select b.business_date::text as date, p.method, sum(p.amount_paise) as amount
        from payments p join bills b on b.id = p.bill_id
        where b.status = 'paid' and b.business_date between ${from} and ${to}
        group by 1, 2`,
  );
  const settles = await rows<{ date: string; method: string; amount: string }>(
    db,
    sql`select business_date::text as date, method, -sum(delta_paise) as amount
        from credit_ledger
        where entry_type = 'payment' and business_date between ${from} and ${to}
        group by 1, 2`,
  );
  const out = new Map<string, ReceivedDay>();
  const day = (date: string) => {
    let d = out.get(date);
    if (!d) {
      d = {
        date,
        cashPaise: 0,
        upiPaise: 0,
        settlementCashPaise: 0,
        settlementUpiPaise: 0,
        creditPaise: 0,
      };
      out.set(date, d);
    }
    return d;
  };
  for (const p of pays) {
    const d = day(p.date);
    if (p.method === "cash") d.cashPaise += num(p.amount);
    else if (p.method === "upi") d.upiPaise += num(p.amount);
    else if (p.method === "credit") d.creditPaise += num(p.amount);
  }
  for (const s of settles) {
    const d = day(s.date);
    if (s.method === "upi") {
      d.upiPaise += num(s.amount);
      d.settlementUpiPaise += num(s.amount);
    } else {
      d.cashPaise += num(s.amount);
      d.settlementCashPaise += num(s.amount);
    }
  }
  return out;
}

/**
 * Credit movements per business date, straight from the ledger: given = credit charges on
 * bills; cancelled = charges reversed by a reopened bill; collected = settlements;
 * writtenOff and adjusted as recorded; opening = imported balances.
 */
export interface CreditDay {
  date: string;
  givenPaise: number;
  cancelledPaise: number;
  collectedPaise: number;
  writtenOffPaise: number;
  adjustedPaise: number;
  openingPaise: number;
  /** Change in what customers owe on this day (sum of every ledger row). */
  netPaise: number;
}

export async function creditByDay(
  db: Executor,
  from: string,
  to: string,
): Promise<Map<string, CreditDay>> {
  const r = await rows<Record<string, string>>(
    db,
    sql`select business_date::text as date,
          coalesce(sum(delta_paise) filter (where entry_type = 'charge'), 0) as given,
          coalesce(-sum(delta_paise) filter (where entry_type = 'reversal'), 0) as cancelled,
          coalesce(-sum(delta_paise) filter (where entry_type = 'payment'), 0) as collected,
          coalesce(-sum(delta_paise) filter (where entry_type = 'writeoff'), 0) as written_off,
          coalesce(sum(delta_paise) filter (where entry_type = 'adjustment'), 0) as adjusted,
          coalesce(sum(delta_paise) filter (where entry_type = 'opening'), 0) as opening,
          sum(delta_paise) as net
        from credit_ledger
        where business_date between ${from} and ${to}
        group by 1`,
  );
  return new Map(
    r.map((x) => [
      x.date!,
      {
        date: x.date!,
        givenPaise: num(x.given),
        cancelledPaise: num(x.cancelled),
        collectedPaise: num(x.collected),
        writtenOffPaise: num(x.written_off),
        adjustedPaise: num(x.adjusted),
        openingPaise: num(x.opening),
        netPaise: num(x.net),
      },
    ]),
  );
}

export function emptyCredit(date: string): CreditDay {
  return {
    date,
    givenPaise: 0,
    cancelledPaise: 0,
    collectedPaise: 0,
    writtenOffPaise: 0,
    adjustedPaise: 0,
    openingPaise: 0,
    netPaise: 0,
  };
}

/**
 * Total owed at the end of each date in [from, to]: per customer, their running balance,
 * counted only while positive (an advance is not "negative credit"). The last value equals
 * today's total outstanding.
 */
export async function outstandingByDay(
  db: Executor,
  dates: string[],
): Promise<Map<string, number>> {
  if (!dates.length) return new Map();
  const last = dates.at(-1)!;
  const r = await rows<{ customer_id: string; date: string; delta: string }>(
    db,
    sql`select customer_id, business_date::text as date, sum(delta_paise) as delta
        from credit_ledger where business_date <= ${last}
        group by 1, 2 order by 2`,
  );
  const balance = new Map<string, number>();
  let total = 0; // sum of positive balances
  const out = new Map<string, number>();
  let i = 0;
  for (const date of dates) {
    while (i < r.length && r[i]!.date <= date) {
      const x = r[i]!;
      const before = balance.get(x.customer_id) ?? 0;
      const after = before + num(x.delta);
      balance.set(x.customer_id, after);
      total += Math.max(0, after) - Math.max(0, before);
      i++;
    }
    out.set(date, total);
  }
  return out;
}
