import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import {
  customers,
  sessionItems,
  sessionSegments,
  sessions,
  snookerTables,
  tableTypes,
  users,
  type Session,
  type SessionStatus,
} from "../../db/schema.js";

export const sessionsRepo = {
  async find(db: Executor, id: string, forUpdate = false): Promise<Session | undefined> {
    const q = db.select().from(sessions).where(eq(sessions.id, id)).limit(1);
    const [row] = forUpdate ? await q.for("update") : await q;
    return row;
  },

  async insert(db: Executor, v: typeof sessions.$inferInsert): Promise<Session> {
    const [row] = await db.insert(sessions).values(v).returning();
    return row!;
  },

  /** Every change bumps the version so stale screens get a 409 on edit or close. */
  async update(
    db: Executor,
    id: string,
    v: Partial<typeof sessions.$inferInsert>,
  ): Promise<Session> {
    const [row] = await db
      .update(sessions)
      .set({ ...v, version: sql`${sessions.version} + 1`, updatedAt: new Date() })
      .where(eq(sessions.id, id))
      .returning();
    return row!;
  },

  async liveSessionOnTable(db: Executor, tableId: string): Promise<Session | undefined> {
    const [row] = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tableId, tableId), inArray(sessions.status, ["open", "paused"])))
      .limit(1);
    return row;
  },

  listByStatus(db: Executor, statuses: SessionStatus[]): Promise<Session[]> {
    return db
      .select()
      .from(sessions)
      .where(inArray(sessions.status, statuses))
      .orderBy(asc(sessions.startedAt));
  },

  /** Segments with table and type names, oldest first. */
  segments(db: Executor, sessionId: string) {
    return db
      .select({
        id: sessionSegments.id,
        tableId: sessionSegments.tableId,
        tableName: snookerTables.name,
        tableTypeId: sessionSegments.tableTypeId,
        tableTypeName: tableTypes.name,
        ratePerHourPaise: sessionSegments.ratePerHourPaise,
        startedAt: sessionSegments.startedAt,
        endedAt: sessionSegments.endedAt,
      })
      .from(sessionSegments)
      .innerJoin(snookerTables, eq(snookerTables.id, sessionSegments.tableId))
      .innerJoin(tableTypes, eq(tableTypes.id, sessionSegments.tableTypeId))
      .where(eq(sessionSegments.sessionId, sessionId))
      .orderBy(asc(sessionSegments.startedAt), asc(sessionSegments.createdAt));
  },

  async insertSegment(db: Executor, v: typeof sessionSegments.$inferInsert) {
    await db.insert(sessionSegments).values(v);
  },

  async endRunningSegment(db: Executor, sessionId: string, at: Date) {
    await db
      .update(sessionSegments)
      .set({ endedAt: at, updatedAt: new Date() })
      .where(and(eq(sessionSegments.sessionId, sessionId), isNull(sessionSegments.endedAt)));
  },

  async setSegmentEnd(db: Executor, segmentId: string, at: Date) {
    await db
      .update(sessionSegments)
      .set({ endedAt: at, updatedAt: new Date() })
      .where(eq(sessionSegments.id, segmentId));
  },

  async setSegmentStart(db: Executor, segmentId: string, at: Date) {
    await db
      .update(sessionSegments)
      .set({ startedAt: at, updatedAt: new Date() })
      .where(eq(sessionSegments.id, segmentId));
  },

  items(db: Executor, sessionId: string) {
    return db
      .select({ item: sessionItems, addedByName: users.name })
      .from(sessionItems)
      .leftJoin(users, eq(users.id, sessionItems.addedBy))
      .where(eq(sessionItems.sessionId, sessionId))
      .orderBy(asc(sessionItems.addedAt), asc(sessionItems.createdAt));
  },

  async insertItem(db: Executor, v: typeof sessionItems.$inferInsert) {
    const [row] = await db.insert(sessionItems).values(v).returning();
    return row!;
  },

  async findItem(db: Executor, sessionId: string, itemId: string) {
    const [row] = await db
      .select()
      .from(sessionItems)
      .where(and(eq(sessionItems.id, itemId), eq(sessionItems.sessionId, sessionId)))
      .limit(1);
    return row;
  },

  async deleteItem(db: Executor, itemId: string) {
    await db.delete(sessionItems).where(eq(sessionItems.id, itemId));
  },

  async customerName(
    db: Executor,
    customerId: string | null,
  ): Promise<{ id: string; name: string; phone: string | null } | null> {
    if (!customerId) return null;
    const [row] = await db
      .select({ id: customers.id, name: customers.name, phone: customers.phone })
      .from(customers)
      .where(eq(customers.id, customerId))
      .limit(1);
    return row ?? null;
  },
};
