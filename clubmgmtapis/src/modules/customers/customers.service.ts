import { parseRupeesToPaise } from "@snooker/billing-engine";
import { desc, eq, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import {
  bills,
  creditLedger,
  customerBalance,
  customers,
  users,
  type Customer,
  type Role,
} from "../../db/schema.js";
import { isUniqueViolation } from "../../lib/db-errors.js";
import { badRequest, conflict, forbidden, notFound, unprocessable } from "../../lib/errors.js";
import { runIdempotent, type IdempotencyRequest } from "../../lib/idempotency.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { businessDateAt, dueOf, insertLedger, lockCustomer } from "../credit/credit-ledger.js";
import { parseCsv, similarNames } from "./csv.js";
import { customersRepo, normalizePhone, publicCustomer } from "./customers.repo.js";

function phoneOrThrow(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const p = normalizePhone(raw);
  if (!p) throw badRequest("INVALID_PHONE", "Enter a 10-digit mobile number");
  return p;
}

export const OPENING_IMPORT_REASON = "Opening balance (import";

/** "2026-03-10", "10/03/2026" or "10-03-2026" (day first, as Excel writes it in India). */
export function parseSince(raw: string): string | null {
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(raw);
  const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  if (y < 2000) return null;
  return dt.toISOString().slice(0, 10);
}

export interface ImportRow {
  line: number;
  name: string;
  phone: string | null;
  amountPaise: number | null;
  /** The date the debt started (optional `since` column); null = not given, the import date is used. */
  since: string | null;
  action: "create" | "match" | null;
  customerId: string | null;
  problem: string | null;
}

export function createCustomersService(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  async function view(id: string) {
    const c = await customersRepo.findById(db, id);
    if (!c) throw notFound("Customer");
    return publicCustomer(c, await dueOf(db, id));
  }

  async function possibleDuplicates(name: string, exceptId?: string) {
    const candidates = await customersRepo.nameCandidates(db, name);
    return candidates
      .filter((c) => c.id !== exceptId && similarNames(c.name, name))
      .slice(0, 5)
      .map((c) => ({ id: c.id, name: c.name, phone: c.phone, isActive: c.isActive }));
  }

  /** Reads the CSV and decides, for every line, whether it creates or matches a customer. */
  async function planImport(
    csv: string,
    today: string,
  ): Promise<{ rows: ImportRow[]; totalPaise: number; problems: number }> {
    const table = parseCsv(csv);
    if (!table.length) throw badRequest("EMPTY_FILE", "The file has no rows");
    const head = table[0]!.map((h) => h.trim().toLowerCase());
    const hasHeader = head.includes("name");
    const col = (key: string, fallback: number) =>
      hasHeader ? head.findIndex((h) => h.startsWith(key)) : fallback;
    const [ci, pi, ai] = [col("name", 0), col("phone", 1), col("amount", 2)];
    const si = hasHeader ? head.findIndex((h) => h === "since" || h.startsWith("since ")) : 3;
    if (ci < 0 || ai < 0)
      throw badRequest(
        "BAD_HEADER",
        "The header must have name and amount columns (phone is optional)",
      );

    const rows: ImportRow[] = [];
    const seenPhones = new Set<string>();
    const seenNames = new Set<string>();
    const dataRows = hasHeader ? table.slice(1) : table;
    for (const [i, r] of dataRows.entries()) {
      const line = i + (hasHeader ? 2 : 1);
      const name = (r[ci] ?? "").trim();
      const rawPhone = pi >= 0 ? (r[pi] ?? "").trim() : "";
      const amountPaise = parseRupeesToPaise(r[ai] ?? "");
      const row: ImportRow = {
        line,
        name,
        phone: null,
        amountPaise,
        since: null,
        action: null,
        customerId: null,
        problem: null,
      };
      rows.push(row);
      if (!name) {
        row.problem = "Name is missing";
        continue;
      }
      if (rawPhone) {
        row.phone = normalizePhone(rawPhone);
        if (!row.phone) {
          row.problem = `"${rawPhone}" is not a 10-digit mobile number`;
          continue;
        }
      }
      if (!amountPaise) {
        row.problem = `Amount "${r[ai] ?? ""}" is not a positive rupee amount`;
        continue;
      }
      const rawSince = si >= 0 ? (r[si] ?? "").trim() : "";
      if (rawSince) {
        row.since = parseSince(rawSince);
        if (!row.since) {
          row.problem = `Since "${rawSince}" is not a date (use 2026-03-10 or 10/03/2026)`;
          continue;
        }
        if (row.since > today) {
          row.problem = `Since ${row.since} is in the future`;
          continue;
        }
      }
      const key = row.phone ?? `name:${name.toLowerCase()}`;
      if (row.phone ? seenPhones.has(row.phone) : seenNames.has(key)) {
        row.problem = "Appears twice in the file";
        continue;
      }
      if (row.phone) seenPhones.add(row.phone);
      else seenNames.add(key);

      let existing: Customer | undefined;
      if (row.phone) existing = await customersRepo.findByPhone(db, row.phone);
      else {
        const same = await customersRepo.findByNameLower(db, name);
        if (same.length > 1) {
          row.problem = `Several customers are called "${name}". Add a phone number to choose one`;
          continue;
        }
        existing = same[0];
      }
      if (existing) {
        const [hasOpening] = await db
          .select({ id: creditLedger.id })
          .from(creditLedger)
          .where(
            sql`${creditLedger.customerId} = ${existing.id} and ${creditLedger.entryType} = 'opening'`,
          )
          .limit(1);
        if (hasOpening) {
          row.problem = `${existing.name} already has an opening balance`;
          continue;
        }
        row.action = "match";
        row.customerId = existing.id;
      } else {
        row.action = "create";
      }
    }
    return {
      rows,
      totalPaise: rows.filter((r) => !r.problem).reduce((s, r) => s + (r.amountPaise ?? 0), 0),
      problems: rows.filter((r) => r.problem).length,
    };
  }

  return {
    view,

    async list(
      f: { q?: string; hasDues?: boolean; includeInactive?: boolean; limit: number },
      role: Role,
    ) {
      const rows = await customersRepo.list(db, {
        ...f,
        includeInactive: role === "admin" && f.includeInactive,
      });
      return rows.map(({ customer, duePaise }) => publicCustomer(customer, Number(duePaise)));
    },

    /**
     * Creates a customer. A clashing phone is refused outright; a similar name is refused
     * with POSSIBLE_DUPLICATE (listing the matches) unless `ignoreDuplicates` is true.
     */
    async create(
      v: { name: string; phone?: string | null; notes?: string | null; ignoreDuplicates?: boolean },
      actor: Actor,
    ) {
      const phone = phoneOrThrow(v.phone);
      if (phone) {
        const same = await customersRepo.findByPhone(db, phone);
        if (same) {
          throw conflict("PHONE_TAKEN", `This phone number belongs to ${same.name}`, {
            matches: [{ id: same.id, name: same.name, phone: same.phone, isActive: same.isActive }],
          });
        }
      }
      if (!v.ignoreDuplicates) {
        const matches = await possibleDuplicates(v.name);
        if (matches.length) {
          throw conflict("POSSIBLE_DUPLICATE", "A customer with a similar name already exists", {
            matches,
          });
        }
      }
      try {
        return await db.transaction(async (tx) => {
          const [c] = await tx
            .insert(customers)
            .values({
              name: v.name,
              phone,
              notes: v.notes?.trim() || null,
              createdBy: actor.userId,
            })
            .returning();
          await writeAudit(tx, {
            ...actor,
            entityType: "customer",
            entityId: c!.id,
            action: "customer.create",
            after: publicCustomer(c!),
          });
          return publicCustomer(c!);
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("PHONE_TAKEN", "This phone number is already used by another customer");
        throw e;
      }
    },

    async update(
      id: string,
      v: {
        name?: string;
        phone?: string | null;
        notes?: string | null;
        creditLimitPaise?: number | null;
        isActive?: boolean;
      },
      actor: Actor,
      role: Role,
    ) {
      if (role !== "admin" && (v.creditLimitPaise !== undefined || v.isActive !== undefined)) {
        throw forbidden(
          "ADMIN_ONLY_FIELD",
          "Only an admin can change the credit limit or deactivate a customer",
        );
      }
      const patch: Partial<typeof customers.$inferInsert> = {};
      if (v.name !== undefined) patch.name = v.name;
      if (v.phone !== undefined) patch.phone = phoneOrThrow(v.phone);
      if (v.notes !== undefined) patch.notes = v.notes?.trim() || null;
      if (v.creditLimitPaise !== undefined) patch.creditLimitPaise = v.creditLimitPaise;
      if (v.isActive !== undefined) patch.isActive = v.isActive;
      try {
        await db.transaction(async (tx) => {
          const before = await lockCustomer(tx, id);
          const [after] = await tx
            .update(customers)
            .set({ ...patch, updatedAt: now() })
            .where(eq(customers.id, id))
            .returning();
          await writeAudit(tx, {
            ...actor,
            entityType: "customer",
            entityId: id,
            action: v.creditLimitPaise !== undefined ? "customer.limit_change" : "customer.update",
            before: publicCustomer(before),
            after: publicCustomer(after!),
          });
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("PHONE_TAKEN", "This phone number is already used by another customer");
        throw e;
      }
      return view(id);
    },

    /** Ledger entries, newest first, each with the amount due after it. */
    async ledger(id: string, f: { beforeId?: number; limit: number }) {
      const c = await customersRepo.findById(db, id);
      if (!c) throw notFound("Customer");
      const l = db
        .select({
          id: creditLedger.id,
          entryType: creditLedger.entryType,
          deltaPaise: creditLedger.deltaPaise,
          billId: creditLedger.billId,
          method: creditLedger.method,
          reference: creditLedger.reference,
          reason: creditLedger.reason,
          businessDate: creditLedger.businessDate,
          createdAt: creditLedger.createdAt,
          createdBy: creditLedger.createdBy,
          balance:
            sql<number>`(sum(${creditLedger.deltaPaise}) over (order by ${creditLedger.id}))::int`.as(
              "balance",
            ),
        })
        .from(creditLedger)
        .where(eq(creditLedger.customerId, id))
        .as("l");
      const rows = await db
        .select({
          id: l.id,
          entryType: l.entryType,
          deltaPaise: l.deltaPaise,
          billId: l.billId,
          method: l.method,
          reference: l.reference,
          reason: l.reason,
          businessDate: l.businessDate,
          createdAt: l.createdAt,
          balance: l.balance,
          billNumber: bills.billNumber,
          createdByName: users.name,
        })
        .from(l)
        .leftJoin(bills, eq(bills.id, l.billId))
        .leftJoin(users, eq(users.id, l.createdBy))
        .where(f.beforeId ? sql`${l.id} < ${f.beforeId}` : undefined)
        .orderBy(desc(l.id))
        .limit(f.limit);
      const items = rows.map((r) => ({
        id: Number(r.id),
        entryType: r.entryType,
        deltaPaise: r.deltaPaise,
        amountPaise: Math.abs(r.deltaPaise),
        balanceAfterPaise: Number(r.balance),
        billId: r.billId,
        billNumber: r.billNumber,
        method: r.method,
        reference: r.reference,
        reason: r.reason,
        businessDate: r.businessDate,
        createdAt: new Date(r.createdAt as unknown as string).toISOString(),
        createdByName: r.createdByName,
      }));
      const last = items.at(-1);
      return {
        duePaise: await dueOf(db, id),
        items,
        nextCursor: items.length === f.limit && last ? String(last.id) : null,
      };
    },

    /** Money received against the balance. 1 paisa up to the full amount due; no advance money in v1. */
    async settle(
      id: string,
      v: { amountPaise: number; method: "cash" | "upi"; reference?: string | null },
      idem: IdempotencyRequest,
      actor: Actor,
    ) {
      return runIdempotent(db, idem, 201, async (tx) => {
        const c = await lockCustomer(tx, id);
        const due = await dueOf(tx, id);
        if (due <= 0) throw unprocessable("NOTHING_DUE", `${c.name} owes nothing`);
        if (v.amountPaise > due) {
          throw unprocessable(
            "OVERPAYMENT",
            `${c.name} owes only ₹${(due / 100).toFixed(2)}. Take at most that`,
            { duePaise: due },
          );
        }
        const at = now();
        const entry = await insertLedger(tx, {
          customerId: id,
          entryType: "payment",
          deltaPaise: -v.amountPaise,
          method: v.method,
          reference: v.reference,
          businessDate: await businessDateAt(tx, at),
          createdBy: actor.userId,
        });
        await writeAudit(tx, {
          ...actor,
          entityType: "customer",
          entityId: id,
          action: "credit.settlement",
          before: { duePaise: due },
          after: {
            duePaise: due - v.amountPaise,
            amountPaise: v.amountPaise,
            method: v.method,
            reference: entry.reference,
          },
        });
        return {
          entryId: Number(entry.id),
          duePaise: due - v.amountPaise,
          businessDate: entry.businessDate,
        };
      });
    },

    /** Admin only: signed correction with a reason. The due may not go below zero in v1. */
    async adjust(id: string, v: { deltaPaise: number; reason: string }, actor: Actor) {
      return db.transaction(async (tx) => {
        const c = await lockCustomer(tx, id);
        const due = await dueOf(tx, id);
        if (due + v.deltaPaise < 0) {
          throw unprocessable(
            "BELOW_ZERO",
            `${c.name} owes ₹${(due / 100).toFixed(2)}; the balance cannot go below zero`,
            { duePaise: due },
          );
        }
        await insertLedger(tx, {
          customerId: id,
          entryType: "adjustment",
          deltaPaise: v.deltaPaise,
          reason: v.reason,
          businessDate: await businessDateAt(tx, now()),
          createdBy: actor.userId,
        });
        await writeAudit(tx, {
          ...actor,
          entityType: "customer",
          entityId: id,
          action: "credit.adjustment",
          before: { duePaise: due },
          after: { duePaise: due + v.deltaPaise },
          reason: v.reason,
        });
        return { duePaise: due + v.deltaPaise };
      });
    },

    /** Admin only: forgive part or all of the due, with a reason. */
    async writeOff(id: string, v: { amountPaise: number; reason: string }, actor: Actor) {
      return db.transaction(async (tx) => {
        const c = await lockCustomer(tx, id);
        const due = await dueOf(tx, id);
        if (v.amountPaise > due) {
          throw unprocessable("OVER_WRITEOFF", `${c.name} owes only ₹${(due / 100).toFixed(2)}`, {
            duePaise: due,
          });
        }
        await insertLedger(tx, {
          customerId: id,
          entryType: "writeoff",
          deltaPaise: -v.amountPaise,
          reason: v.reason,
          businessDate: await businessDateAt(tx, now()),
          createdBy: actor.userId,
        });
        await writeAudit(tx, {
          ...actor,
          entityType: "customer",
          entityId: id,
          action: "credit.writeoff",
          before: { duePaise: due },
          after: { duePaise: due - v.amountPaise },
          reason: v.reason,
        });
        return { duePaise: due - v.amountPaise };
      });
    },

    /** Opening balances from Excel. A dry run only reports; a real run writes everything or nothing. */
    async importOpening(v: { csv: string; dryRun: boolean }, actor: Actor) {
      const today = await businessDateAt(db, now());
      const plan = await planImport(v.csv, today);
      if (v.dryRun) return { dryRun: true, ...plan, imported: 0 };
      if (plan.problems)
        throw unprocessable(
          "IMPORT_HAS_PROBLEMS",
          "Fix the problem rows first (run a dry run to see them)",
          plan,
        );
      await db.transaction(async (tx) => {
        const date = await businessDateAt(tx, now());
        for (const r of plan.rows) {
          let customerId = r.customerId;
          if (r.action === "create") {
            const [c] = await tx
              .insert(customers)
              .values({ name: r.name, phone: r.phone, createdBy: actor.userId })
              .returning();
            customerId = c!.id;
          }
          await lockCustomer(tx, customerId!);
          await insertLedger(tx, {
            customerId: customerId!,
            entryType: "opening",
            deltaPaise: r.amountPaise!,
            reason: r.since
              ? `${OPENING_IMPORT_REASON}, since ${r.since})`
              : `${OPENING_IMPORT_REASON}, date unknown)`,
            businessDate: r.since ?? date,
            createdBy: actor.userId,
          });
        }
        await writeAudit(tx, {
          ...actor,
          entityType: "credit",
          entityId: null,
          action: "credit.import_opening",
          after: {
            customers: plan.rows.length,
            totalPaise: plan.totalPaise,
            created: plan.rows.filter((r) => r.action === "create").length,
          },
        });
      });
      return { dryRun: false, ...plan, imported: plan.rows.length };
    },

    async summary() {
      const [totals] = await db
        .select({
          totalDuePaise: sql<number>`coalesce(sum(${customerBalance.duePaise}) filter (where ${customerBalance.duePaise} > 0), 0)::int`,
          customersWithDues: sql<number>`count(*) filter (where ${customerBalance.duePaise} > 0)::int`,
        })
        .from(customerBalance);
      const top = await customersRepo.list(db, { hasDues: true, includeInactive: true, limit: 5 });
      return {
        totalDuePaise: Number(totals?.totalDuePaise ?? 0),
        customersWithDues: Number(totals?.customersWithDues ?? 0),
        topDebtors: top.map(({ customer, duePaise }) => ({
          id: customer.id,
          name: customer.name,
          phone: customer.phone,
          duePaise: Number(duePaise),
        })),
      };
    },
  };
}

export type CustomersService = ReturnType<typeof createCustomersService>;
