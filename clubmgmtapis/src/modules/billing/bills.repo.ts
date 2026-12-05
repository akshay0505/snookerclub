import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import {
  billLines,
  bills,
  payments,
  sessions,
  snookerTables,
  users,
  type Bill,
} from "../../db/schema.js";

export const billsRepo = {
  async nextNumber(db: Executor): Promise<number> {
    const res = await db.execute<{ n: string }>(sql`select nextval('bill_number_seq') as n`);
    return Number(res.rows[0]!.n);
  },

  async insert(db: Executor, v: typeof bills.$inferInsert): Promise<Bill> {
    const [row] = await db.insert(bills).values(v).returning();
    return row!;
  },

  async insertLines(db: Executor, rows: (typeof billLines.$inferInsert)[]) {
    if (rows.length) await db.insert(billLines).values(rows);
  },

  async insertPayments(db: Executor, rows: (typeof payments.$inferInsert)[]) {
    if (rows.length) await db.insert(payments).values(rows);
  },

  async find(db: Executor, id: string, forUpdate = false): Promise<Bill | undefined> {
    const q = db.select().from(bills).where(eq(bills.id, id)).limit(1);
    const [row] = forUpdate ? await q.for("update") : await q;
    return row;
  },

  lines(db: Executor, billId: string) {
    return db
      .select()
      .from(billLines)
      .where(eq(billLines.billId, billId))
      .orderBy(asc(billLines.lineNo));
  },

  payments(db: Executor, billIds: string[]) {
    if (billIds.length === 0) return Promise.resolve([]);
    return db
      .select({ payment: payments, receivedByName: users.name })
      .from(payments)
      .leftJoin(users, eq(users.id, payments.receivedBy))
      .where(inArray(payments.billId, billIds))
      .orderBy(asc(payments.receivedAt), asc(payments.method), asc(payments.amountPaise));
  },

  async reverse(db: Executor, id: string, by: string, reason: string, at: Date) {
    await db
      .update(bills)
      .set({
        status: "reversed",
        reversedAt: at,
        reversedBy: by,
        reverseReason: reason,
        updatedAt: at,
      })
      .where(eq(bills.id, id));
    await db
      .update(payments)
      .set({ reversedAt: at, reversedBy: by, updatedAt: at })
      .where(eq(payments.billId, id));
  },

  list(
    db: Executor,
    f: { businessDate: string; kind?: "session" | "counter"; customerId?: string },
  ) {
    const where: SQL[] = [eq(bills.businessDate, f.businessDate)];
    if (f.kind) where.push(eq(bills.kind, f.kind));
    if (f.customerId) where.push(eq(bills.customerId, f.customerId));
    return db
      .select({ bill: bills, tableName: snookerTables.name, closedByName: users.name })
      .from(bills)
      .leftJoin(sessions, eq(sessions.id, bills.sessionId))
      .leftJoin(snookerTables, eq(snookerTables.id, sessions.tableId))
      .leftJoin(users, eq(users.id, bills.closedBy))
      .where(and(...where))
      .orderBy(desc(bills.closedAt));
  },

  async userName(db: Executor, id: string | null) {
    if (!id) return null;
    const [row] = await db
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row?.name ?? null;
  },
};
