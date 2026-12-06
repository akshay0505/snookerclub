import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import {
  counterOrderItems,
  counterOrders,
  users,
  type CounterOrder,
  type CounterOrderStatus,
} from "../../db/schema.js";

export const counterTabsRepo = {
  async find(db: Executor, id: string, forUpdate = false): Promise<CounterOrder | undefined> {
    const q = db.select().from(counterOrders).where(eq(counterOrders.id, id)).limit(1);
    const [row] = forUpdate ? await q.for("update") : await q;
    return row;
  },

  async insert(db: Executor, v: typeof counterOrders.$inferInsert): Promise<CounterOrder> {
    const [row] = await db.insert(counterOrders).values(v).returning();
    return row!;
  },

  /** Every change bumps the version so a stale "Pay" is refused. */
  async update(
    db: Executor,
    id: string,
    v: Partial<typeof counterOrders.$inferInsert>,
  ): Promise<CounterOrder> {
    const [row] = await db
      .update(counterOrders)
      .set({ ...v, version: sql`${counterOrders.version} + 1`, updatedAt: new Date() })
      .where(eq(counterOrders.id, id))
      .returning();
    return row!;
  },

  listByStatus(db: Executor, status: CounterOrderStatus) {
    return db
      .select({ order: counterOrders, createdByName: users.name })
      .from(counterOrders)
      .leftJoin(users, eq(users.id, counterOrders.createdBy))
      .where(eq(counterOrders.status, status))
      .orderBy(desc(counterOrders.createdAt));
  },

  items(db: Executor, orderId: string) {
    return db
      .select({ item: counterOrderItems, addedByName: users.name })
      .from(counterOrderItems)
      .leftJoin(users, eq(users.id, counterOrderItems.addedBy))
      .where(eq(counterOrderItems.orderId, orderId))
      .orderBy(asc(counterOrderItems.addedAt), asc(counterOrderItems.createdAt));
  },

  async insertItems(db: Executor, rows: (typeof counterOrderItems.$inferInsert)[]) {
    if (!rows.length) return [];
    return db.insert(counterOrderItems).values(rows).returning();
  },

  async findItem(db: Executor, orderId: string, itemId: string) {
    const [row] = await db
      .select()
      .from(counterOrderItems)
      .where(and(eq(counterOrderItems.id, itemId), eq(counterOrderItems.orderId, orderId)))
      .limit(1);
    return row;
  },

  async deleteItem(db: Executor, itemId: string) {
    await db.delete(counterOrderItems).where(eq(counterOrderItems.id, itemId));
  },
};
