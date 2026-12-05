import type { FreeMinuteLot } from "@snooker/billing-engine";
import { and, asc, eq, gt, inArray, isNull, lte, or } from "drizzle-orm";
import type { Db, Executor } from "../../db/client.js";
import { freeMinuteLots, freeMinuteUsages } from "../../db/schema.js";
import { conflict, unprocessable } from "../../lib/errors.js";
import { lockCustomer } from "../credit/credit-ledger.js";

/** Lots with minutes left that have not expired at `at`, in the engine's shape. */
export async function usableLots(
  db: Executor,
  customerId: string,
  at: Date,
): Promise<FreeMinuteLot[]> {
  const rows = await db
    .select()
    .from(freeMinuteLots)
    .where(
      and(
        eq(freeMinuteLots.customerId, customerId),
        gt(freeMinuteLots.minutesRemaining, 0),
        or(isNull(freeMinuteLots.expiresAt), gt(freeMinuteLots.expiresAt, at)),
      ),
    )
    .orderBy(asc(freeMinuteLots.createdAt));
  return rows.map((l) => ({
    id: l.id,
    tableTypeId: l.tableTypeId,
    minutesRemaining: l.minutesRemaining,
    expiresAt: l.expiresAt?.toISOString() ?? null,
    createdAt: l.createdAt.toISOString(),
  }));
}

/** Takes minutes out of one lot and records why. The caller holds the customer lock. */
async function useMinutes(
  db: Executor,
  v: {
    lotId: string;
    minutes: number;
    kind: "bill" | "adjustment" | "expiry" | "recharge_reversal";
    billId?: string | null;
    reason?: string | null;
    actorId: string | null;
  },
) {
  const [lot] = await db
    .select()
    .from(freeMinuteLots)
    .where(eq(freeMinuteLots.id, v.lotId))
    .limit(1)
    .for("no key update");
  if (!lot || lot.minutesRemaining < v.minutes) {
    throw conflict(
      "FREE_MINUTES_CHANGED",
      "Free minutes changed while this bill was open. Reload and try again",
    );
  }
  await db
    .update(freeMinuteLots)
    .set({ minutesRemaining: lot.minutesRemaining - v.minutes, updatedAt: new Date() })
    .where(eq(freeMinuteLots.id, lot.id));
  await db.insert(freeMinuteUsages).values({
    lotId: lot.id,
    billId: v.billId ?? null,
    kind: v.kind,
    minutesUsed: v.minutes,
    reason: v.reason ?? null,
    createdBy: v.actorId,
  });
  return lot;
}

/** Applies the engine's free-minute plan to the lots, checking each lot is still usable. */
export async function applyFreeMinutePlan(
  db: Executor,
  plan: { lotId: string; minutes: number }[],
  v: { billId: string; at: Date; actorId: string | null },
) {
  for (const p of plan) {
    const lot = await useMinutes(db, {
      lotId: p.lotId,
      minutes: p.minutes,
      kind: "bill",
      billId: v.billId,
      actorId: v.actorId,
    });
    if (lot.expiresAt && lot.expiresAt <= v.at) {
      throw conflict(
        "FREE_MINUTES_CHANGED",
        "Some free minutes expired while this bill was open. Reload and try again",
      );
    }
  }
}

export interface RestoreNote {
  lotId: string;
  minutes: number;
  expired: boolean;
}

/**
 * Reopen: puts the bill's membership minutes back into the exact lots. A lot that has expired since gets them back and loses them again straight away
 * (an expiry entry), so the history shows both and nothing expired becomes usable.
 */
export async function restoreBillMinutes(
  db: Executor,
  v: {
    billId: string;
    at: Date;
    actorId: string | null;
  },
) {
  const notes: RestoreNote[] = [];
  const usages = await db
    .select({ usage: freeMinuteUsages, lot: freeMinuteLots })
    .from(freeMinuteUsages)
    .innerJoin(freeMinuteLots, eq(freeMinuteLots.id, freeMinuteUsages.lotId))
    .where(
      and(
        eq(freeMinuteUsages.billId, v.billId),
        eq(freeMinuteUsages.kind, "bill"),
        isNull(freeMinuteUsages.restoredAt),
      ),
    );
  for (const { usage, lot } of usages) {
    await lockCustomer(db, lot.customerId);
    const [fresh] = await db
      .select()
      .from(freeMinuteLots)
      .where(eq(freeMinuteLots.id, lot.id))
      .limit(1)
      .for("no key update");
    await db
      .update(freeMinuteLots)
      .set({ minutesRemaining: fresh!.minutesRemaining + usage.minutesUsed, updatedAt: new Date() })
      .where(eq(freeMinuteLots.id, lot.id));
    await db
      .update(freeMinuteUsages)
      .set({ restoredAt: v.at, updatedAt: new Date() })
      .where(eq(freeMinuteUsages.id, usage.id));
    const expired = !!lot.expiresAt && lot.expiresAt <= v.at;
    if (expired) {
      await useMinutes(db, {
        lotId: lot.id,
        minutes: usage.minutesUsed,
        kind: "expiry",
        reason: "Restored after the lot had expired",
        actorId: v.actorId,
      });
    }
    notes.push({ lotId: lot.id, minutes: usage.minutesUsed, expired });
  }
  return notes;
}

/** Writes expiry entries for lots past their expiry that still show minutes. Safe to repeat. */
export async function expireDueLots(db: Db, at: Date) {
  const due = await db
    .select({ id: freeMinuteLots.id, customerId: freeMinuteLots.customerId })
    .from(freeMinuteLots)
    .where(and(gt(freeMinuteLots.minutesRemaining, 0), lte(freeMinuteLots.expiresAt, at)));
  let expired = 0;
  for (const lot of due) {
    await db.transaction(async (tx) => {
      await lockCustomer(tx, lot.customerId);
      const [fresh] = await tx
        .select()
        .from(freeMinuteLots)
        .where(eq(freeMinuteLots.id, lot.id))
        .limit(1)
        .for("no key update");
      if (!fresh || fresh.minutesRemaining <= 0) return;
      await useMinutes(tx, {
        lotId: fresh.id,
        minutes: fresh.minutesRemaining,
        kind: "expiry",
        reason: "Expired",
        actorId: null,
      });
      expired += fresh.minutesRemaining;
    });
  }
  return { lots: due.length, minutes: expired };
}

export async function grantLot(
  db: Executor,
  v: {
    customerId: string;
    minutes: number;
    tableTypeId: string | null;
    validityDays: number | null;
    at: Date;
    source: "recharge" | "adjustment";
    planId?: string | null;
    billId?: string | null;
    reason?: string | null;
    actorId: string | null;
  },
) {
  const [lot] = await db
    .insert(freeMinuteLots)
    .values({
      customerId: v.customerId,
      planId: v.planId ?? null,
      billId: v.billId ?? null,
      tableTypeId: v.tableTypeId,
      minutesGranted: v.minutes,
      minutesRemaining: v.minutes,
      expiresAt: v.validityDays ? new Date(v.at.getTime() + v.validityDays * 86_400_000) : null,
      source: v.source,
      reason: v.reason ?? null,
      createdBy: v.actorId,
    })
    .returning();
  return lot!;
}

/** Takes minutes off a customer's lots for an admin adjustment: matching type, earliest expiry first. */
export async function removeMinutes(
  db: Executor,
  v: {
    customerId: string;
    minutes: number;
    tableTypeId: string | null;
    at: Date;
    reason: string;
    actorId: string | null;
  },
) {
  const lots = await usableLots(db, v.customerId, v.at);
  const ordered = lots
    .filter((l) => v.tableTypeId === null || l.tableTypeId === v.tableTypeId)
    .sort(
      (a, b) =>
        (a.expiresAt ?? "9999").localeCompare(b.expiresAt ?? "9999") ||
        a.createdAt.localeCompare(b.createdAt),
    );
  const available = ordered.reduce((s, l) => s + l.minutesRemaining, 0);
  if (available < v.minutes)
    throw unprocessable("NOT_ENOUGH_MINUTES", `Only ${available} free minutes can be removed`, {
      availableMinutes: available,
    });
  let need = v.minutes;
  for (const l of ordered) {
    if (need <= 0) break;
    const take = Math.min(need, l.minutesRemaining);
    await useMinutes(db, {
      lotId: l.id,
      minutes: take,
      kind: "adjustment",
      reason: v.reason,
      actorId: v.actorId,
    });
    need -= take;
  }
}

/**
 * Reopening a membership (recharge) bill takes its minutes back out. Refused once any of them
 * has been used on a bill or removed by an admin, since that can no longer be cleanly undone.
 */
export async function reverseRecharge(
  db: Executor,
  v: { billId: string; at: Date; actorId: string | null; reason: string },
) {
  const lots = await db.select().from(freeMinuteLots).where(eq(freeMinuteLots.billId, v.billId));
  if (!lots.length) return;
  await lockCustomer(db, lots[0]!.customerId);
  for (const lot of lots) {
    const used = await db
      .select({ id: freeMinuteUsages.id })
      .from(freeMinuteUsages)
      .where(
        and(
          eq(freeMinuteUsages.lotId, lot.id),
          isNull(freeMinuteUsages.restoredAt),
          inArray(freeMinuteUsages.kind, ["bill", "adjustment"]),
        ),
      )
      .limit(1);
    if (used.length) {
      throw unprocessable(
        "RECHARGE_ALREADY_USED",
        "Some of these minutes have already been played, so this membership cannot be reopened. An admin can remove the remaining minutes instead",
      );
    }
  }
  for (const lot of lots) {
    const [fresh] = await db
      .select()
      .from(freeMinuteLots)
      .where(eq(freeMinuteLots.id, lot.id))
      .limit(1)
      .for("no key update");
    if (fresh && fresh.minutesRemaining > 0) {
      await useMinutes(db, {
        lotId: lot.id,
        minutes: fresh.minutesRemaining,
        kind: "recharge_reversal",
        billId: v.billId,
        reason: v.reason,
        actorId: v.actorId,
      });
    }
  }
}

export { useMinutes };
