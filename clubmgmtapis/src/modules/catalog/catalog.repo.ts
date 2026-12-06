import { and, asc, desc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import {
  products,
  sessions,
  snookerTables,
  tableTypeRates,
  tableTypes,
  type Product,
  type SnookerTable,
  type TableType,
} from "../../db/schema.js";

export const catalogRepo = {
  listTableTypes(db: Executor): Promise<TableType[]> {
    return db.select().from(tableTypes).orderBy(asc(tableTypes.sortOrder), asc(tableTypes.name));
  },

  async findTableType(db: Executor, id: string, forUpdate = false): Promise<TableType | undefined> {
    const q = db.select().from(tableTypes).where(eq(tableTypes.id, id)).limit(1);
    const [row] = forUpdate ? await q.for("update") : await q;
    return row;
  },

  async updateTableType(
    db: Executor,
    id: string,
    v: Partial<Pick<TableType, "roundingStepMinutes" | "roundingMode" | "minChargeMinutes">>,
  ) {
    const [row] = await db
      .update(tableTypes)
      .set({ ...v, updatedAt: new Date() })
      .where(eq(tableTypes.id, id))
      .returning();
    return row!;
  },

  /** Rate in force at `at`: the newest row with effective_from <= at. */
  async rateAt(db: Executor, tableTypeId: string, at: Date): Promise<number | undefined> {
    const [row] = await db
      .select({ rate: tableTypeRates.ratePerHourPaise })
      .from(tableTypeRates)
      .where(
        and(eq(tableTypeRates.tableTypeId, tableTypeId), lte(tableTypeRates.effectiveFrom, at)),
      )
      .orderBy(desc(tableTypeRates.effectiveFrom), desc(tableTypeRates.createdAt))
      .limit(1);
    return row?.rate;
  },

  /** The first rate ever set for a type. Used when a start time is earlier than any rate. */
  async firstRate(db: Executor, tableTypeId: string): Promise<number | undefined> {
    const [row] = await db
      .select({ rate: tableTypeRates.ratePerHourPaise })
      .from(tableTypeRates)
      .where(eq(tableTypeRates.tableTypeId, tableTypeId))
      .orderBy(asc(tableTypeRates.effectiveFrom), asc(tableTypeRates.createdAt))
      .limit(1);
    return row?.rate;
  },

  /** Earliest scheduled future rate, if any. */
  async nextRate(db: Executor, tableTypeId: string, after: Date) {
    const [row] = await db
      .select()
      .from(tableTypeRates)
      .where(
        and(eq(tableTypeRates.tableTypeId, tableTypeId), gt(tableTypeRates.effectiveFrom, after)),
      )
      .orderBy(asc(tableTypeRates.effectiveFrom))
      .limit(1);
    return row;
  },

  rateHistory(db: Executor, tableTypeId: string, limit = 10) {
    return db
      .select()
      .from(tableTypeRates)
      .where(eq(tableTypeRates.tableTypeId, tableTypeId))
      .orderBy(desc(tableTypeRates.effectiveFrom), desc(tableTypeRates.createdAt))
      .limit(limit);
  },

  async insertRate(
    db: Executor,
    v: {
      tableTypeId: string;
      ratePerHourPaise: number;
      effectiveFrom: Date;
      createdBy: string | null;
    },
  ) {
    const [row] = await db.insert(tableTypeRates).values(v).returning();
    return row!;
  },

  listTables(db: Executor, includeInactive: boolean) {
    return db
      .select({ table: snookerTables, typeName: tableTypes.name })
      .from(snookerTables)
      .innerJoin(tableTypes, eq(tableTypes.id, snookerTables.tableTypeId))
      .where(includeInactive ? undefined : eq(snookerTables.isActive, true))
      .orderBy(asc(snookerTables.sortOrder), asc(snookerTables.name));
  },

  async findTable(db: Executor, id: string, forUpdate = false): Promise<SnookerTable | undefined> {
    const q = db.select().from(snookerTables).where(eq(snookerTables.id, id)).limit(1);
    const [row] = forUpdate ? await q.for("update") : await q;
    return row;
  },

  async insertTable(
    db: Executor,
    v: { name: string; tableTypeId: string; sortOrder: number; createdBy: string | null },
  ) {
    const [row] = await db.insert(snookerTables).values(v).returning();
    return row!;
  },

  async updateTable(
    db: Executor,
    id: string,
    v: Partial<Pick<SnookerTable, "name" | "tableTypeId" | "isActive" | "sortOrder">>,
  ) {
    const [row] = await db
      .update(snookerTables)
      .set({ ...v, updatedAt: new Date() })
      .where(eq(snookerTables.id, id))
      .returning();
    return row!;
  },

  async tableHasLiveSession(db: Executor, tableId: string): Promise<boolean> {
    const [row] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.tableId, tableId), inArray(sessions.status, ["open", "paused"])))
      .limit(1);
    return !!row;
  },

  listProducts(db: Executor, includeInactive: boolean): Promise<Product[]> {
    return db
      .select()
      .from(products)
      .where(includeInactive ? undefined : eq(products.isActive, true))
      .orderBy(asc(products.sortOrder), asc(products.category), asc(products.name));
  },

  async findProduct(db: Executor, id: string, forUpdate = false): Promise<Product | undefined> {
    const q = db.select().from(products).where(eq(products.id, id)).limit(1);
    const [row] = forUpdate ? await q.for("no key update") : await q;
    return row;
  },

  findProducts(db: Executor, ids: string[]): Promise<Product[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return db.select().from(products).where(inArray(products.id, ids));
  },

  async insertProduct(db: Executor, v: typeof products.$inferInsert) {
    const [row] = await db.insert(products).values(v).returning();
    return row!;
  },

  async updateProduct(db: Executor, id: string, v: Partial<typeof products.$inferInsert>) {
    const [row] = await db
      .update(products)
      .set({ ...v, updatedAt: new Date() })
      .where(eq(products.id, id))
      .returning();
    return row!;
  },

  async maxSortOrder(db: Executor, table: "tables" | "products"): Promise<number> {
    const t = table === "tables" ? snookerTables : products;
    const [row] = await db.select({ m: sql<number>`coalesce(max(${t.sortOrder}), 0)` }).from(t);
    return Number(row?.m ?? 0);
  },
};
