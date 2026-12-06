import { businessDate } from "@snooker/billing-engine";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import {
  creditLedger,
  customerBalance,
  customers,
  type CreditEntryType,
  type Customer,
} from "../../db/schema.js";
import { notFound, unprocessable } from "../../lib/errors.js";
import { formatPaise } from "@snooker/billing-engine";
import { settingsRepo } from "../settings/settings.repo.js";

/** Amount due per customer (positive = they owe the club). */
export async function balancesOf(
  db: Executor,
  customerIds: string[],
): Promise<Map<string, number>> {
  if (!customerIds.length) return new Map();
  const rows = await db
    .select()
    .from(customerBalance)
    .where(inArray(customerBalance.customerId, customerIds));
  return new Map(rows.map((r) => [r.customerId, Number(r.duePaise)]));
}

export async function dueOf(db: Executor, customerId: string) {
  return (await balancesOf(db, [customerId])).get(customerId) ?? 0;
}

/**
 * Locks the customer row for the rest of the transaction, so two bills or settlements for
 * the same customer are checked one after the other. NO KEY UPDATE (not UPDATE) so it does
 * not deadlock with the KEY SHARE lock that inserting a ledger row takes on the customer.
 */
export async function lockCustomer(db: Executor, customerId: string): Promise<Customer> {
  const [c] = await db
    .select()
    .from(customers)
    .where(eq(customers.id, customerId))
    .limit(1)
    .for("no key update");
  if (!c) throw notFound("Customer");
  return c;
}

export async function businessDateAt(db: Executor, at: Date) {
  const s = await settingsRepo.get(db);
  return businessDate(at, s.timezone, s.businessDayCutoffHour);
}

export interface LedgerInsert {
  customerId: string;
  entryType: CreditEntryType;
  deltaPaise: number;
  billId?: string | null;
  method?: "cash" | "upi" | null;
  reference?: string | null;
  reason?: string | null;
  businessDate: string;
  createdBy: string | null;
}

export async function insertLedger(db: Executor, e: LedgerInsert) {
  const [row] = await db
    .insert(creditLedger)
    .values({
      customerId: e.customerId,
      entryType: e.entryType,
      deltaPaise: e.deltaPaise,
      billId: e.billId ?? null,
      method: e.method ?? null,
      reference: e.reference?.trim() || null,
      reason: e.reason?.trim() || null,
      businessDate: e.businessDate,
      createdBy: e.createdBy,
    })
    .returning();
  return row!;
}

/** The limit check, shared by bills (charges) and admin adjustments that raise the due. */
export function assertWithinLimit(c: Customer, duePaise: number, extraPaise: number) {
  if (c.creditLimitPaise === null) return;
  if (duePaise + extraPaise > c.creditLimitPaise) {
    const available = Math.max(0, c.creditLimitPaise - duePaise);
    throw unprocessable(
      "CREDIT_LIMIT_EXCEEDED",
      `${c.name} can take only ${formatPaise(available)} more on credit (owes ${formatPaise(duePaise)}, limit ${formatPaise(c.creditLimitPaise)})`,
      { customerId: c.id, duePaise, limitPaise: c.creditLimitPaise, availablePaise: available },
    );
  }
}

/**
 * Puts the credit part of a bill on the customer's account. Called inside the bill's
 * transaction: a refused limit rolls the whole bill back.
 */
export async function chargeCredit(
  db: Executor,
  v: {
    customerId: string | null;
    amountPaise: number;
    billId: string;
    at: Date;
    actorId: string | null;
  },
) {
  if (v.amountPaise <= 0) return;
  if (!v.customerId) {
    throw unprocessable(
      "CREDIT_NEEDS_CUSTOMER",
      "Credit needs a saved customer. Pick or add the customer first",
    );
  }
  const c = await lockCustomer(db, v.customerId);
  if (!c.isActive)
    throw unprocessable("CUSTOMER_INACTIVE", `${c.name} is marked inactive and cannot take credit`);
  assertWithinLimit(c, await dueOf(db, c.id), v.amountPaise);
  await insertLedger(db, {
    customerId: c.id,
    entryType: "charge",
    deltaPaise: v.amountPaise,
    billId: v.billId,
    businessDate: await businessDateAt(db, v.at),
    createdBy: v.actorId,
  });
}

/** When a bill is reopened: cancel whatever credit it still holds on any account. */
export async function reverseBillCredit(
  db: Executor,
  billId: string,
  at: Date,
  actorId: string | null,
  reason: string,
) {
  const nets = await db
    .select({
      customerId: creditLedger.customerId,
      net: sql<number>`sum(${creditLedger.deltaPaise})::int`,
    })
    .from(creditLedger)
    .where(
      and(eq(creditLedger.billId, billId), inArray(creditLedger.entryType, ["charge", "reversal"])),
    )
    .groupBy(creditLedger.customerId);
  const date = await businessDateAt(db, at);
  for (const n of nets) {
    if (Number(n.net) <= 0) continue;
    await lockCustomer(db, n.customerId);
    await insertLedger(db, {
      customerId: n.customerId,
      entryType: "reversal",
      deltaPaise: -Number(n.net),
      billId,
      reason,
      businessDate: date,
      createdBy: actorId,
    });
  }
}
