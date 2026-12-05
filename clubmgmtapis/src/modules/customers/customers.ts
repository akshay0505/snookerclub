import { desc, eq, ilike, or } from "drizzle-orm";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import type { Db, Executor } from "../../db/client.js";
import { customers, type Customer } from "../../db/schema.js";
import { isUniqueViolation } from "../../lib/db-errors.js";
import { badRequest, conflict } from "../../lib/errors.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import type { Guards } from "../../middleware/guards.js";
import { writeAudit, type Actor } from "../audit/audit.js";

/** "+91 98765-43210" → "9876543210". Returns null if it is not a 10-digit Indian mobile number. */
export function normalizePhone(raw: string): string | null {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function publicCustomer(c: Customer) {
  return { id: c.id, name: c.name, phone: c.phone, createdAt: c.createdAt.toISOString() };
}

export const customersRepo = {
  async findById(db: Executor, id: string): Promise<Customer | undefined> {
    const [row] = await db.select().from(customers).where(eq(customers.id, id)).limit(1);
    return row;
  },

  search(db: Executor, q: string, limit: number) {
    const term = q.trim();
    const digits = term.replace(/\D/g, "");
    const conds = [];
    if (term) conds.push(ilike(customers.name, `%${term.replace(/[%_\\]/g, "\\$&")}%`));
    if (digits.length >= 3) conds.push(ilike(customers.phone, `%${digits}%`));
    return db
      .select()
      .from(customers)
      .where(conds.length ? or(...conds) : undefined)
      .orderBy(desc(customers.updatedAt))
      .limit(limit);
  },
};

const createBody = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  phone: z.string().trim().max(20).optional().nullable(),
});
const searchQuery = z.object({
  q: z.string().max(80).default(""),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export function createCustomersService(deps: { db: Db }) {
  return {
    async search(q: string, limit: number) {
      return (await customersRepo.search(deps.db, q, limit)).map(publicCustomer);
    },

    async create(v: { name: string; phone?: string | null }, actor: Actor) {
      let phone: string | null = null;
      if (v.phone) {
        phone = normalizePhone(v.phone);
        if (!phone) throw badRequest("INVALID_PHONE", "Enter a 10-digit mobile number");
      }
      try {
        return await deps.db.transaction(async (tx) => {
          const [c] = await tx
            .insert(customers)
            .values({ name: v.name, phone, createdBy: actor.userId })
            .returning();
          await writeAudit(tx, {
            userId: actor.userId,
            requestId: actor.requestId,
            entityType: "customer",
            entityId: c!.id,
            action: "customer.create",
            after: publicCustomer(c!),
          });
          return publicCustomer(c!);
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("PHONE_TAKEN", "A customer with this phone number already exists");
        throw e;
      }
    },
  };
}

export type CustomersService = ReturnType<typeof createCustomersService>;

export function customersRoutes(d: { guards: Guards; customers: CustomersService }) {
  const r = Router();
  const list = async (req: Request, res: Response) => {
    const q = parse(searchQuery, req.query);
    res.json({ items: await d.customers.search(q.q, q.limit) });
  };
  r.get("/", d.guards.requireRole("admin", "worker"), list);
  r.get("/search", d.guards.requireRole("admin", "worker"), list);
  r.post("/", d.guards.requireRole("admin", "worker"), async (req, res) => {
    res
      .status(201)
      .json({ customer: await d.customers.create(parse(createBody, req.body), actorOf(req)) });
  });
  return r;
}
