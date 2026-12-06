import { formatPaise } from "@snooker/billing-engine";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Db, Executor } from "../../db/client.js";
import { cashEntries, dayClosings, users, type CashEntryType } from "../../db/schema.js";
import { conflict, unprocessable } from "../../lib/errors.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { num, rows, type DashCtx } from "./context.js";
import { addDays } from "./days.js";

/**
 * Day-end closing. Expected cash for a business date =
 *   float + cash on bills (sales and membership plans) + cash credit settlements
 *   − cash paid out + cash put in.
 * Closing never locks bills; a bill reopened later on a closed day is warned about and logged.
 */
export async function expectedFor(db: Executor, date: string) {
  const [bills] = await rows<Record<string, string>>(
    db,
    sql`select
          coalesce(sum(p.amount_paise) filter (where p.method = 'cash' and b.kind <> 'recharge'), 0) as cash_sales,
          coalesce(sum(p.amount_paise) filter (where p.method = 'cash' and b.kind = 'recharge'), 0) as cash_membership,
          coalesce(sum(p.amount_paise) filter (where p.method = 'upi' and b.kind <> 'recharge'), 0) as upi_sales,
          coalesce(sum(p.amount_paise) filter (where p.method = 'upi' and b.kind = 'recharge'), 0) as upi_membership,
          coalesce(sum(p.amount_paise) filter (where p.method = 'credit'), 0) as credit_sales
        from payments p join bills b on b.id = p.bill_id
        where b.status = 'paid' and b.business_date = ${date}`,
  );
  const [settle] = await rows<Record<string, string>>(
    db,
    sql`select
          coalesce(-sum(delta_paise) filter (where method = 'cash'), 0) as cash,
          coalesce(-sum(delta_paise) filter (where method = 'upi'), 0) as upi
        from credit_ledger where entry_type = 'payment' and business_date = ${date}`,
  );
  const [till] = await rows<Record<string, string>>(
    db,
    sql`select
          coalesce(sum(amount_paise) filter (where type = 'float'), 0) as float,
          coalesce(sum(amount_paise) filter (where type = 'cash_out'), 0) as cash_out,
          coalesce(sum(amount_paise) filter (where type = 'cash_in'), 0) as cash_in
        from cash_entries where business_date = ${date}`,
  );
  const c = {
    openingFloatPaise: num(till?.float),
    cashSalesPaise: num(bills?.cash_sales),
    cashMembershipPaise: num(bills?.cash_membership),
    cashSettlementsPaise: num(settle?.cash),
    cashOutPaise: num(till?.cash_out),
    cashInPaise: num(till?.cash_in),
  };
  const u = {
    upiSalesPaise: num(bills?.upi_sales),
    upiMembershipPaise: num(bills?.upi_membership),
    upiSettlementsPaise: num(settle?.upi),
  };
  return {
    cash: {
      ...c,
      expectedPaise:
        c.openingFloatPaise +
        c.cashSalesPaise +
        c.cashMembershipPaise +
        c.cashSettlementsPaise -
        c.cashOutPaise +
        c.cashInPaise,
    },
    upi: { ...u, expectedPaise: u.upiSalesPaise + u.upiMembershipPaise + u.upiSettlementsPaise },
    creditSalesPaise: num(bills?.credit_sales),
  };
}

/** "₹150 short", "₹20 over", "Matches". */
export function differenceText(diff: number) {
  if (diff === 0) return "Matches";
  return `${formatPaise(Math.abs(diff))} ${diff < 0 ? "short" : "over"}`;
}

async function closingRow(db: Executor, date: string, lock = false) {
  const q = db.select().from(dayClosings).where(eq(dayClosings.businessDate, date)).limit(1);
  const [row] = lock ? await q.for("update") : await q;
  return row;
}

/** Closed and not reopened since. */
export async function isDayClosed(db: Executor, date: string) {
  const row = await closingRow(db, date);
  return !!row && !row.reopenedAt;
}

function closingView(
  row: typeof dayClosings.$inferSelect | undefined,
  closedByName?: string | null,
) {
  if (!row) return null;
  return {
    businessDate: row.businessDate,
    openingFloatPaise: row.openingFloatPaise,
    expectedCashPaise: row.expectedCashPaise,
    countedCashPaise: row.countedCashPaise,
    differencePaise: row.differencePaise,
    differenceText: differenceText(row.differencePaise),
    expectedUpiPaise: row.expectedUpiPaise,
    notes: row.notes,
    closedAt: row.closedAt.toISOString(),
    closedByName: closedByName ?? null,
    reopenedAt: row.reopenedAt?.toISOString() ?? null,
    reopenReason: row.reopenReason,
  };
}

export function createClosingService(deps: { db: Db }) {
  const { db } = deps;

  async function view(ctx: DashCtx, date: string) {
    if (date > ctx.today) throw unprocessable("FUTURE_DATE", "That business day has not started");
    const row = await closingRow(db, date);
    const by = row?.closedBy
      ? (await db.select({ name: users.name }).from(users).where(eq(users.id, row.closedBy)))[0]
      : undefined;
    const entries = await db
      .select({ e: cashEntries, byName: users.name })
      .from(cashEntries)
      .leftJoin(users, eq(users.id, cashEntries.createdBy))
      .where(eq(cashEntries.businessDate, date))
      .orderBy(asc(cashEntries.createdAt));
    const reopenedBills = row
      ? await rows<{ id: string; bill_number: string; reversed_at: Date }>(
          db,
          sql`select id, bill_number, reversed_at from bills
              where business_date = ${date} and status = 'reversed' and reversed_at > ${row.closedAt.toISOString()}
              order by reversed_at`,
        )
      : [];
    return {
      businessDate: date,
      isToday: date === ctx.today,
      status: !row ? "open" : row.reopenedAt ? "reopened" : "closed",
      expected: await expectedFor(db, date),
      closing: closingView(row, by?.name),
      entries: entries.map(({ e, byName }) => ({
        id: e.id,
        type: e.type,
        amountPaise: e.amountPaise,
        reason: e.reason,
        createdAt: e.createdAt.toISOString(),
        createdByName: byName,
      })),
      /** Bills of this day reopened after it was closed: the counted cash may no longer match. */
      reopenedAfterClosing: reopenedBills.map((b) => ({
        id: b.id,
        billNumber: b.bill_number,
        reversedAt: new Date(b.reversed_at).toISOString(),
      })),
    };
  }

  return {
    view,

    async close(
      ctx: DashCtx,
      date: string,
      v: { countedCashPaise: number; notes: string | null },
      actor: Actor,
    ) {
      if (date > ctx.today) throw unprocessable("FUTURE_DATE", "That business day has not started");
      await db.transaction(async (tx) => {
        // Serialises two admins closing the same day; the unique index is the backstop.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`day_closing:${date}`}))`);
        const existing = await closingRow(tx, date, true);
        if (existing && !existing.reopenedAt)
          throw conflict(
            "DAY_ALREADY_CLOSED",
            "This day is already closed. Reopen it to change it",
          );
        const e = await expectedFor(tx, date);
        const values = {
          openingFloatPaise: e.cash.openingFloatPaise,
          expectedCashPaise: e.cash.expectedPaise,
          countedCashPaise: v.countedCashPaise,
          differencePaise: v.countedCashPaise - e.cash.expectedPaise,
          expectedUpiPaise: e.upi.expectedPaise,
          notes: v.notes,
          closedBy: actor.userId,
          closedAt: ctx.now,
          reopenedAt: null,
          reopenedBy: null,
          reopenReason: null,
          updatedAt: ctx.now,
        };
        if (existing)
          await tx.update(dayClosings).set(values).where(eq(dayClosings.id, existing.id));
        else await tx.insert(dayClosings).values({ businessDate: date, ...values });
        await writeAudit(tx, {
          ...actor,
          entityType: "day_closing",
          entityId: date,
          action: "day.close",
          before: existing ? closingView(existing) : null,
          after: {
            expectedCashPaise: values.expectedCashPaise,
            countedCashPaise: values.countedCashPaise,
            differencePaise: values.differencePaise,
            expectedUpiPaise: values.expectedUpiPaise,
          },
          reason: v.notes,
        });
      });
      return view(ctx, date);
    },

    async reopen(ctx: DashCtx, date: string, reason: string, actor: Actor) {
      await db.transaction(async (tx) => {
        const row = await closingRow(tx, date, true);
        if (!row || row.reopenedAt) throw conflict("DAY_NOT_CLOSED", "This day is not closed");
        await tx
          .update(dayClosings)
          .set({
            reopenedAt: ctx.now,
            reopenedBy: actor.userId,
            reopenReason: reason,
            updatedAt: ctx.now,
          })
          .where(eq(dayClosings.id, row.id));
        await writeAudit(tx, {
          ...actor,
          entityType: "day_closing",
          entityId: date,
          action: "day.reopen",
          before: closingView(row),
          reason,
        });
      });
      return view(ctx, date);
    },

    async addCashEntry(
      ctx: DashCtx,
      v: { businessDate?: string; type: CashEntryType; amountPaise: number; reason: string | null },
      actor: Actor,
    ) {
      const date = v.businessDate ?? ctx.today;
      if (date > ctx.today) throw unprocessable("FUTURE_DATE", "That business day has not started");
      if (date < addDays(ctx.today, -31))
        throw unprocessable("TOO_OLD", "Cash entries can go back at most 31 days");
      if (v.type !== "float" && !v.reason)
        throw unprocessable("REASON_REQUIRED", "Say what the cash was for");
      await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`day_closing:${date}`}))`);
        if (await isDayClosed(tx, date))
          throw conflict("DAY_CLOSED", "This day is closed. Reopen it to add cash entries");
        const [row] = await tx
          .insert(cashEntries)
          .values({
            businessDate: date,
            type: v.type,
            amountPaise: v.amountPaise,
            reason: v.reason,
            createdBy: actor.userId,
            createdAt: ctx.now,
            updatedAt: ctx.now,
          })
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "cash_entry",
          entityId: row!.id,
          action: `cash.${v.type}`,
          after: { businessDate: date, amountPaise: v.amountPaise },
          reason: v.reason,
        });
      });
      return view(ctx, date);
    },

    /** Recent closings, newest first. */
    async history(ctx: DashCtx, days: number) {
      const r = await db
        .select({ c: dayClosings, byName: users.name })
        .from(dayClosings)
        .leftJoin(users, eq(users.id, dayClosings.closedBy))
        .where(and(sql`${dayClosings.businessDate} >= ${addDays(ctx.today, -days)}`))
        .orderBy(sql`${dayClosings.businessDate} desc`);
      return { items: r.map(({ c, byName }) => closingView(c, byName)!) };
    },
  };
}

/** The previous business day had activity and is not closed. */
export async function previousDayUnclosed(db: Executor, ctx: DashCtx) {
  const prev = addDays(ctx.today, -1);
  if (await isDayClosed(db, prev)) return null;
  const [r] = await rows<{ n: string }>(
    db,
    sql`select (select count(*) from bills where business_date = ${prev})
             + (select count(*) from credit_ledger where business_date = ${prev} and entry_type = 'payment')
             + (select count(*) from cash_entries where business_date = ${prev}) as n`,
  );
  return num(r?.n) > 0 ? prev : null;
}

export type ClosingService = ReturnType<typeof createClosingService>;
