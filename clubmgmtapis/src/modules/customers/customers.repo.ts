import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { customerBalance, customers, type Customer } from "../../db/schema.js";

/** "+91 98765-43210" → "9876543210". Returns null if it is not a 10-digit Indian mobile number. */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function publicCustomer(c: Customer, duePaise = 0) {
  return {
    id: c.id,
    name: c.name,
    phone: c.phone,
    notes: c.notes,
    creditLimitPaise: c.creditLimitPaise,
    isActive: c.isActive,
    duePaise,
    createdAt: c.createdAt.toISOString(),
  };
}

const escapeLike = (s: string) => s.replace(/[%_\\]/g, "\\$&");

export const customersRepo = {
  async findById(db: Executor, id: string): Promise<Customer | undefined> {
    const [row] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    return row;
  },

  async findByPhone(db: Executor, phone: string): Promise<Customer | undefined> {
    const [row] = await db.select().from(customers).where(eq(customers.phone, phone)).limit(1);
    return row;
  },

  findByNameLower(db: Executor, name: string) {
    return db
      .select()
      .from(customers)
      .where(sql`lower(${customers.name}) = ${name.trim().toLowerCase()}`);
  },

  /** Name or phone search, with amount due, most owed first. */
  list(
    db: Executor,
    f: { q?: string; hasDues?: boolean; includeInactive?: boolean; limit: number },
  ) {
    const where: SQL[] = [];
    const term = f.q?.trim() ?? "";
    if (term) {
      const digits = term.replace(/\D/g, "");
      const conds = [ilike(customers.name, `%${escapeLike(term)}%`)];
      if (digits.length >= 3) conds.push(ilike(customers.phone, `%${digits}%`));
      where.push(or(...conds)!);
    }
    if (!f.includeInactive) where.push(eq(customers.isActive, true));
    if (f.hasDues) where.push(sql`coalesce(${customerBalance.duePaise}, 0) > 0`);
    return db
      .select({
        customer: customers,
        duePaise: sql<number>`coalesce(${customerBalance.duePaise}, 0)::int`,
      })
      .from(customers)
      .leftJoin(customerBalance, eq(customerBalance.customerId, customers.id))
      .where(and(...where))
      .orderBy(desc(sql`coalesce(${customerBalance.duePaise}, 0)`), customers.name)
      .limit(f.limit);
  },

  /** Possible duplicates by name: candidates sharing the first word, compared in code. */
  nameCandidates(db: Executor, name: string) {
    const first = name.trim().split(/\s+/)[0] ?? "";
    return db
      .select()
      .from(customers)
      .where(ilike(customers.name, `%${escapeLike(first.slice(0, 4))}%`))
      .limit(100);
  },
};
