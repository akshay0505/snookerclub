import { and, desc, eq, sql } from "drizzle-orm";
import type { Db, Executor } from "../../db/client.js";
import { creditFollowups, customers, users } from "../../db/schema.js";
import { badRequest, conflict, notFound } from "../../lib/errors.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { OPENING_IMPORT_REASON } from "../customers/customers.service.js";
import {
  ageCredit,
  AGEING_BUCKETS,
  emptyBuckets,
  type Ageing,
  type AgeingEntry,
} from "./credit-ageing.js";
import { num, pct, rows, type DashCtx } from "./context.js";
import { addDays, daysBetween } from "./days.js";
import { creditByDay } from "./money.js";

export interface CustomerCredit {
  customerId: string;
  name: string;
  phone: string | null;
  isActive: boolean;
  creditLimitPaise: number | null;
  ageing: Ageing;
  lastPaymentDate: string | null;
  lastVisitDate: string | null;
  daysSinceVisit: number | null;
  limitUsedPercent: number | null;
  followup: { id: string; note: string; promisedOn: string | null; createdAt: string } | null;
  atRisk: boolean;
  nearLimit: boolean;
}

/** Ledger rows per customer, in the order they were written. */
async function ledgerByCustomer(db: Executor, customerId?: string) {
  const where = customerId ? sql`where customer_id = ${customerId}` : sql``;
  const r = await rows<{
    customer_id: string;
    entry_type: AgeingEntry["entryType"];
    delta_paise: number;
    bill_id: string | null;
    business_date: string;
    reason: string | null;
  }>(
    db,
    sql`select customer_id, entry_type, delta_paise, bill_id, business_date::text as business_date, reason
        from credit_ledger ${where} order by customer_id, id`,
  );
  const out = new Map<string, AgeingEntry[]>();
  for (const x of r) {
    const list = out.get(x.customer_id) ?? [];
    list.push({
      entryType: x.entry_type,
      deltaPaise: num(x.delta_paise),
      billId: x.bill_id,
      businessDate: x.business_date,
      dateUnknown:
        x.entry_type === "opening" &&
        !(x.reason ?? "").startsWith(`${OPENING_IMPORT_REASON}, since`) &&
        (x.reason ?? "").startsWith(OPENING_IMPORT_REASON),
    });
    out.set(x.customer_id, list);
  }
  return out;
}

/** Every customer who owes something, with ageing, last payment, last visit and follow-up. */
export async function creditCustomers(
  db: Executor,
  ctx: DashCtx,
  customerId?: string,
): Promise<CustomerCredit[]> {
  const ledgers = await ledgerByCustomer(db, customerId);
  const owing = [...ledgers.entries()]
    .map(([id, entries]) => ({ id, ageing: ageCredit(entries, ctx.today, ctx.overdueDays) }))
    .filter((x) => customerId || x.ageing.duePaise > 0);
  if (!owing.length) return [];
  const ids = owing.map((o) => o.id);
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const info = await rows<{
    id: string;
    name: string;
    phone: string | null;
    is_active: boolean;
    credit_limit_paise: number | null;
    last_payment: string | null;
    last_visit: string | null;
  }>(
    db,
    sql`select c.id, c.name, c.phone, c.is_active, c.credit_limit_paise,
          (select max(business_date)::text from credit_ledger l
            where l.customer_id = c.id and l.entry_type = 'payment') as last_payment,
          (select max(business_date)::text from bills b
            where b.customer_id = c.id and b.kind <> 'recharge') as last_visit
        from customers c where c.id in (${idList})`,
  );
  const fups = await rows<{
    id: string;
    customer_id: string;
    note: string;
    promised_on: string | null;
    created_at: Date;
  }>(
    db,
    sql`select distinct on (customer_id) id, customer_id, note, promised_on::text as promised_on, created_at
        from credit_followups where status = 'open' and customer_id in (${idList})
        order by customer_id, created_at desc`,
  );
  const infoById = new Map(info.map((i) => [i.id, i]));
  const fupById = new Map(fups.map((f) => [f.customer_id, f]));
  const t = ctx.thresholds;
  return owing.map(({ id, ageing }) => {
    const c = infoById.get(id)!;
    const f = fupById.get(id);
    const daysSinceVisit = c.last_visit ? daysBetween(c.last_visit, ctx.today) : null;
    const limit = c.credit_limit_paise === null ? null : num(c.credit_limit_paise);
    const limitUsedPercent = limit ? pct(ageing.duePaise, limit) : null;
    return {
      customerId: id,
      name: c.name,
      phone: c.phone,
      isActive: c.is_active,
      creditLimitPaise: limit,
      ageing,
      lastPaymentDate: c.last_payment,
      lastVisitDate: c.last_visit,
      daysSinceVisit,
      limitUsedPercent,
      followup: f
        ? {
            id: f.id,
            note: f.note,
            promisedOn: f.promised_on,
            createdAt: new Date(f.created_at).toISOString(),
          }
        : null,
      atRisk:
        ageing.overduePaise > 0 &&
        (daysSinceVisit === null || daysSinceVisit >= t.atRiskNoVisitDays),
      nearLimit: limitUsedPercent !== null && limitUsedPercent >= t.nearLimitPercent,
    };
  });
}

function publicRow(c: CustomerCredit) {
  const ageing: Partial<Ageing> = { ...c.ageing };
  delete ageing.lots; // internal detail, not sent
  return { ...c, ageing: ageing as Omit<Ageing, "lots"> };
}

export const CREDIT_FILTERS = ["all", "overdue", "at_risk", "near_limit", "no_followup"] as const;
export type CreditFilter = (typeof CREDIT_FILTERS)[number];

export function createCreditDashboard(deps: { db: Db }) {
  const { db } = deps;

  return {
    async overview(ctx: DashCtx) {
      const list = await creditCustomers(db, ctx);
      const buckets = emptyBuckets();
      let total = 0;
      let overdue = 0;
      let unknown = 0;
      for (const c of list) {
        total += c.ageing.duePaise;
        overdue += c.ageing.overduePaise;
        for (const b of AGEING_BUCKETS) buckets[b.key] += c.ageing.buckets[b.key];
        if (c.ageing.hasUnknownDate)
          unknown += c.ageing.lots
            .filter((l) => l.dateUnknown)
            .reduce((s, l) => s + l.remainingPaise, 0);
      }
      const monthStart = `${ctx.today.slice(0, 7)}-01`;
      const month = [...(await creditByDay(db, monthStart, ctx.today)).values()];
      const given = month.reduce((s, d) => s + d.givenPaise - d.cancelledPaise, 0);
      const collected = month.reduce((s, d) => s + d.collectedPaise, 0);
      const target = ctx.settings.creditTargetPaise;
      return {
        today: ctx.today,
        overdueAfterDays: ctx.overdueDays,
        totalOutstandingPaise: total,
        customersWithDues: list.length,
        overduePaise: overdue,
        overdueCustomers: list.filter((c) => c.ageing.overduePaise > 0).length,
        unknownDatePaise: unknown,
        buckets: AGEING_BUCKETS.map((b) => ({
          key: b.key,
          label: b.label,
          amountPaise: buckets[b.key],
        })),
        month: {
          from: monthStart,
          givenPaise: given,
          collectedPaise: collected,
          collectionRatePercent: pct(collected, given),
        },
        target:
          target === null
            ? null
            : {
                targetPaise: target,
                met: total <= target,
                /** How far above the target outstanding is (0 when met). */
                abovePaise: Math.max(0, total - target),
              },
        atRiskCustomers: list.filter((c) => c.atRisk).length,
        nearLimitCustomers: list.filter((c) => c.nearLimit).length,
        followupsDue: await followupsDueCount(db, ctx.today),
      };
    },

    async customers(ctx: DashCtx, f: { filter: CreditFilter; bucket?: string }) {
      let list = await creditCustomers(db, ctx);
      if (f.filter === "overdue") list = list.filter((c) => c.ageing.overduePaise > 0);
      if (f.filter === "at_risk") list = list.filter((c) => c.atRisk);
      if (f.filter === "near_limit") list = list.filter((c) => c.nearLimit);
      if (f.filter === "no_followup") list = list.filter((c) => !c.followup);
      if (f.bucket) {
        const key = f.bucket as keyof Ageing["buckets"];
        list = list.filter((c) => (c.ageing.buckets[key] ?? 0) > 0);
      }
      list.sort(
        (a, b) =>
          b.ageing.overdueDays - a.ageing.overdueDays || b.ageing.duePaise - a.ageing.duePaise,
      );
      return { overdueAfterDays: ctx.overdueDays, items: list.map(publicRow) };
    },

    /** Dues older than 180 days from customers not seen for 90 days. Never written off automatically. */
    async writeoffCandidates(ctx: DashCtx) {
      const list = await creditCustomers(db, ctx);
      const items = list
        .map((c) => {
          const oldPaise = c.ageing.lots
            .filter((l) => daysBetween(l.businessDate, ctx.today) > 180)
            .reduce((s, l) => s + l.remainingPaise, 0);
          return { c, oldPaise };
        })
        .filter(
          ({ c, oldPaise }) =>
            oldPaise > 0 && (c.daysSinceVisit === null || c.daysSinceVisit >= 90),
        )
        .sort((a, b) => b.oldPaise - a.oldPaise)
        .map(({ c, oldPaise }) => ({ ...publicRow(c), olderThan180Paise: oldPaise }));
      return { rule: "Dues older than 180 days, no visit for 90 days", items };
    },

    /** One customer's balance after each day they had a ledger entry, plus their ageing. */
    async customerHistory(ctx: DashCtx, customerId: string) {
      const [c] = await db.select().from(customers).where(eq(customers.id, customerId)).limit(1);
      if (!c) throw notFound("Customer");
      const r = await rows<{ date: string; delta: string }>(
        db,
        sql`select business_date::text as date, sum(delta_paise) as delta from credit_ledger
            where customer_id = ${customerId} group by 1 order by 1`,
      );
      let bal = 0;
      const points = r.map((x) => ({ date: x.date, balancePaise: (bal += num(x.delta)) }));
      if (points.length && points.at(-1)!.date < ctx.today)
        points.push({ date: ctx.today, balancePaise: bal });
      const [row] = await creditCustomers(db, ctx, customerId);
      return {
        customer: { id: c.id, name: c.name, phone: c.phone },
        overdueAfterDays: ctx.overdueDays,
        points,
        credit: row ? publicRow(row) : null,
      };
    },

    async listFollowups(ctx: DashCtx, f: { status: "open" | "done"; due: boolean }) {
      const r = await db
        .select({
          f: creditFollowups,
          customerName: customers.name,
          phone: customers.phone,
          createdByName: users.name,
        })
        .from(creditFollowups)
        .innerJoin(customers, eq(customers.id, creditFollowups.customerId))
        .leftJoin(users, eq(users.id, creditFollowups.createdBy))
        .where(
          and(
            eq(creditFollowups.status, f.status),
            f.due ? sql`${creditFollowups.promisedOn} <= ${ctx.today}` : undefined,
          ),
        )
        .orderBy(sql`${creditFollowups.promisedOn} asc nulls last`, desc(creditFollowups.createdAt))
        .limit(200);
      return {
        items: r.map((x) => ({
          ...followupView(x.f),
          customerName: x.customerName,
          phone: x.phone,
          createdByName: x.createdByName,
          due: !!x.f.promisedOn && x.f.promisedOn <= ctx.today && x.f.status === "open",
        })),
      };
    },

    /** Adds a follow-up; the customer's earlier open one is marked done (one open at a time). */
    async addFollowup(
      ctx: DashCtx,
      v: { customerId: string; note: string; promisedOn: string | null },
      actor: Actor,
    ) {
      if (v.promisedOn && v.promisedOn > addDays(ctx.today, 366))
        throw badRequest("BAD_DATE", "The promised date is too far ahead");
      return db.transaction(async (tx) => {
        const [c] = await tx
          .select()
          .from(customers)
          .where(eq(customers.id, v.customerId))
          .limit(1);
        if (!c) throw notFound("Customer");
        await tx
          .update(creditFollowups)
          .set({ status: "done", doneAt: ctx.now, doneBy: actor.userId, updatedAt: ctx.now })
          .where(
            and(eq(creditFollowups.customerId, v.customerId), eq(creditFollowups.status, "open")),
          );
        const [row] = await tx
          .insert(creditFollowups)
          .values({
            customerId: v.customerId,
            note: v.note,
            promisedOn: v.promisedOn,
            createdBy: actor.userId,
            createdAt: ctx.now,
            updatedAt: ctx.now,
          })
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "customer",
          entityId: v.customerId,
          action: "credit.followup_add",
          after: { note: v.note, promisedOn: v.promisedOn },
        });
        return { followup: followupView(row!) };
      });
    },

    async updateFollowup(
      ctx: DashCtx,
      id: string,
      v: { status?: "done"; note?: string; promisedOn?: string | null },
      actor: Actor,
    ) {
      return db.transaction(async (tx) => {
        const [f] = await tx
          .select()
          .from(creditFollowups)
          .where(eq(creditFollowups.id, id))
          .limit(1)
          .for("update");
        if (!f) throw notFound("Follow-up");
        if (f.status === "done") throw conflict("FOLLOWUP_DONE", "This follow-up is already done");
        const [row] = await tx
          .update(creditFollowups)
          .set({
            ...(v.note !== undefined ? { note: v.note } : {}),
            ...(v.promisedOn !== undefined ? { promisedOn: v.promisedOn } : {}),
            ...(v.status === "done"
              ? { status: "done", doneAt: ctx.now, doneBy: actor.userId }
              : {}),
            updatedAt: ctx.now,
          })
          .where(eq(creditFollowups.id, id))
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "customer",
          entityId: f.customerId,
          action: v.status === "done" ? "credit.followup_done" : "credit.followup_update",
          before: { note: f.note, promisedOn: f.promisedOn },
          after: { note: row!.note, promisedOn: row!.promisedOn, status: row!.status },
        });
        return { followup: followupView(row!) };
      });
    },
  };
}

export async function followupsDueCount(db: Executor, today: string) {
  const [r] = await rows<{ n: string }>(
    db,
    sql`select count(*) as n from credit_followups where status = 'open' and promised_on <= ${today}`,
  );
  return num(r?.n);
}

function followupView(f: typeof creditFollowups.$inferSelect) {
  return {
    id: f.id,
    customerId: f.customerId,
    note: f.note,
    promisedOn: f.promisedOn,
    status: f.status,
    createdAt: f.createdAt.toISOString(),
    doneAt: f.doneAt?.toISOString() ?? null,
  };
}

export type CreditDashboard = ReturnType<typeof createCreditDashboard>;
