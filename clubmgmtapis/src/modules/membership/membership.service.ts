import { ENGINE_VERSION } from "@snooker/billing-engine";
import { and, asc, desc, eq, gt, isNull, lte, or, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import {
  bills,
  freeMinuteLots,
  freeMinuteUsages,
  membershipPlans,
  tableTypes,
  users,
  type MembershipPlan,
  type Role,
} from "../../db/schema.js";
import { notFound, unprocessable } from "../../lib/errors.js";
import { runIdempotent, type IdempotencyRequest } from "../../lib/idempotency.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { billViewOf, saveBill, type PaymentInput } from "../billing/billing.service.js";
import { catalogRepo } from "../catalog/catalog.repo.js";
import { lockCustomer } from "../credit/credit-ledger.js";
import { customersRepo } from "../customers/customers.repo.js";
import { expireDueLots, grantLot, removeMinutes } from "./minutes-ledger.js";

export interface PlanInput {
  name: string;
  pricePaise: number;
  minutes: number;
  tableTypeId: string | null;
  validityDays: number | null;
  isActive?: boolean;
  sortOrder?: number;
}

export function publicPlan(p: MembershipPlan, tableTypeName: string | null) {
  return {
    id: p.id,
    name: p.name,
    pricePaise: p.pricePaise,
    minutes: p.minutes,
    tableTypeId: p.tableTypeId,
    tableTypeName,
    validityDays: p.validityDays,
    isActive: p.isActive,
    sortOrder: p.sortOrder,
  };
}

/** "300 min on Medium" / "300 min, any table". */
function minutesLabel(minutes: number, tableTypeName: string | null) {
  return `${minutes} min${tableTypeName ? ` on ${tableTypeName}` : ", any table"}`;
}

/**
 * Memberships are prepaid playing minutes. A customer buys a plan (a "recharge" bill paid by
 * cash or UPI) and gets a lot of minutes with the plan's table type and expiry. Staff choose to
 * apply them when closing a table. There is no money balance: minutes never pay for products.
 */
export function createMembershipService(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  async function typeName(id: string | null) {
    if (!id) return null;
    return (await catalogRepo.findTableType(db, id))?.name ?? null;
  }

  async function checkType(id: string | null) {
    if (id && !(await catalogRepo.findTableType(db, id)))
      throw unprocessable("UNKNOWN_TABLE_TYPE", "Choose a table type");
  }

  return {
    // ---------------------------------------------------------------- plans

    async listPlans(role: Role) {
      const rows = await db
        .select({ plan: membershipPlans, typeName: tableTypes.name })
        .from(membershipPlans)
        .leftJoin(tableTypes, eq(tableTypes.id, membershipPlans.tableTypeId))
        .where(role === "admin" ? undefined : eq(membershipPlans.isActive, true))
        .orderBy(asc(membershipPlans.sortOrder), asc(membershipPlans.pricePaise));
      return rows.map(({ plan, typeName: t }) => publicPlan(plan, t));
    },

    async createPlan(v: PlanInput, actor: Actor) {
      await checkType(v.tableTypeId);
      return db.transaction(async (tx) => {
        const [p] = await tx
          .insert(membershipPlans)
          .values({ ...v, name: v.name.trim(), createdBy: actor.userId })
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "membership_plan",
          entityId: p!.id,
          action: "plan.create",
          after: p,
        });
        return publicPlan(p!, await typeName(p!.tableTypeId));
      });
    },

    /** Minutes already sold keep their own copy of the terms, so editing a plan never changes them. */
    async updatePlan(id: string, v: Partial<PlanInput>, actor: Actor) {
      if (v.tableTypeId !== undefined) await checkType(v.tableTypeId);
      return db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(membershipPlans)
          .where(eq(membershipPlans.id, id))
          .limit(1)
          .for("update");
        if (!before) throw notFound("Plan");
        const [after] = await tx
          .update(membershipPlans)
          .set({ ...v, ...(v.name ? { name: v.name.trim() } : {}), updatedAt: new Date() })
          .where(eq(membershipPlans.id, id))
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "membership_plan",
          entityId: id,
          action: "plan.update",
          before,
          after,
        });
        return publicPlan(after!, await typeName(after!.tableTypeId));
      });
    },

    // ---------------------------------------------------------------- buying a membership

    /** Sells a plan: a 'recharge' bill paid by cash or UPI, and the plan's minutes as a new lot. */
    async recharge(
      customerId: string,
      v: { planId: string; method: "cash" | "upi"; reference?: string | null },
      idem: IdempotencyRequest,
      actor: Actor,
      role: Role,
    ) {
      return runIdempotent(db, idem, 201, async (tx) => {
        const c = await lockCustomer(tx, customerId);
        if (!c.isActive) throw unprocessable("CUSTOMER_INACTIVE", `${c.name} is marked inactive`);
        const [plan] = await tx
          .select()
          .from(membershipPlans)
          .where(eq(membershipPlans.id, v.planId))
          .limit(1);
        if (!plan || !plan.isActive)
          throw unprocessable("UNKNOWN_PLAN", "That plan is not available");
        const tName = await typeName(plan.tableTypeId);
        const at = now();
        const amount = plan.pricePaise;
        const description = `Membership: ${plan.name} (${minutesLabel(plan.minutes, tName)}${plan.validityDays ? `, ${plan.validityDays} days` : ""})`;
        const payment: PaymentInput = {
          method: v.method,
          amountPaise: amount,
          reference: v.reference ?? null,
        };
        const bill = await saveBill(tx, {
          result: {
            engineVersion: ENGINE_VERSION,
            // "recharge" is a bill line type of its own; the engine never produces it.
            lines: [
              {
                lineType: "recharge" as never,
                description,
                quantity: 1,
                unitAmountPaise: amount,
                amountPaise: amount,
                productId: null,
                unitCostPaise: null,
                meta: { planId: plan.id, minutes: plan.minutes },
              },
            ],
            time: null,
            tableChargePaise: 0,
            discountPaise: 0,
            itemsTotalPaise: 0,
            subtotalPaise: amount,
            adjustmentPaise: 0,
            totalPaise: amount,
            freeMinutesUsed: 0,
            freeMinutePlan: [],
          },
          kind: "recharge",
          sessionId: null,
          customerId: c.id,
          customerName: c.name,
          adjustmentReason: null,
          payments: [payment],
          at,
          actor,
        });
        const lot = await grantLot(tx, {
          customerId: c.id,
          minutes: plan.minutes,
          tableTypeId: plan.tableTypeId,
          validityDays: plan.validityDays,
          at,
          source: "recharge",
          planId: plan.id,
          billId: bill.id,
          actorId: actor.userId,
        });
        await writeAudit(tx, {
          ...actor,
          entityType: "customer",
          entityId: c.id,
          action: "membership.recharge",
          after: {
            billNumber: bill.billNumber,
            amountPaise: amount,
            planId: plan.id,
            minutes: plan.minutes,
            lotId: lot.id,
          },
        });
        return {
          bill: await billViewOf(tx, bill, role),
          lot: {
            id: lot.id,
            minutes: lot.minutesGranted,
            tableTypeName: tName,
            expiresAt: lot.expiresAt?.toISOString() ?? null,
          },
        };
      });
    },

    // ---------------------------------------------------------------- membership view

    async membership(customerId: string) {
      const c = await customersRepo.findById(db, customerId);
      if (!c) throw notFound("Customer");
      const at = now();
      const lots = await db
        .select({ lot: freeMinuteLots, typeName: tableTypes.name, billNumber: bills.billNumber })
        .from(freeMinuteLots)
        .leftJoin(tableTypes, eq(tableTypes.id, freeMinuteLots.tableTypeId))
        .leftJoin(bills, eq(bills.id, freeMinuteLots.billId))
        .where(eq(freeMinuteLots.customerId, customerId))
        .orderBy(desc(freeMinuteLots.createdAt));
      const lotViews = lots.map(({ lot, typeName: t, billNumber }) => {
        const expired = !!lot.expiresAt && lot.expiresAt <= at;
        return {
          id: lot.id,
          tableTypeId: lot.tableTypeId,
          tableTypeName: t,
          minutesGranted: lot.minutesGranted,
          minutesRemaining: expired ? 0 : lot.minutesRemaining,
          expiresAt: lot.expiresAt?.toISOString() ?? null,
          status: expired
            ? ("expired" as const)
            : lot.minutesRemaining > 0
              ? ("active" as const)
              : ("used" as const),
          source: lot.source,
          billId: lot.billId,
          billNumber,
          reason: lot.reason,
          createdAt: lot.createdAt.toISOString(),
        };
      });
      const byType = new Map<
        string,
        {
          tableTypeId: string | null;
          tableTypeName: string | null;
          minutes: number;
          nextExpiry: string | null;
        }
      >();
      for (const l of lotViews.filter((x) => x.status === "active")) {
        const k = l.tableTypeId ?? "any";
        const cur = byType.get(k) ?? {
          tableTypeId: l.tableTypeId,
          tableTypeName: l.tableTypeName,
          minutes: 0,
          nextExpiry: null,
        };
        cur.minutes += l.minutesRemaining;
        if (l.expiresAt && (!cur.nextExpiry || l.expiresAt < cur.nextExpiry))
          cur.nextExpiry = l.expiresAt;
        byType.set(k, cur);
      }

      const usage = await db
        .select({
          usage: freeMinuteUsages,
          typeName: tableTypes.name,
          billNumber: bills.billNumber,
          createdByName: users.name,
        })
        .from(freeMinuteUsages)
        .innerJoin(freeMinuteLots, eq(freeMinuteLots.id, freeMinuteUsages.lotId))
        .leftJoin(tableTypes, eq(tableTypes.id, freeMinuteLots.tableTypeId))
        .leftJoin(bills, eq(bills.id, freeMinuteUsages.billId))
        .leftJoin(users, eq(users.id, freeMinuteUsages.createdBy))
        .where(eq(freeMinuteLots.customerId, customerId))
        .orderBy(desc(freeMinuteUsages.id))
        .limit(100);

      return {
        customerId,
        minutes: [...byType.values()],
        totalMinutes: [...byType.values()].reduce((s, m) => s + m.minutes, 0),
        lots: lotViews,
        usage: usage.map(({ usage: u, typeName: t, billNumber, createdByName }) => ({
          id: Number(u.id),
          lotId: u.lotId,
          kind: u.kind,
          minutes: u.minutesUsed,
          tableTypeName: t,
          billId: u.billId,
          billNumber,
          reason: u.reason,
          restoredAt: u.restoredAt?.toISOString() ?? null,
          createdAt: u.createdAt.toISOString(),
          createdByName,
        })),
      };
    },

    // ---------------------------------------------------------------- admin

    /** Add minutes (a new lot) or remove them (earliest expiry first), with a reason. */
    async adjust(
      customerId: string,
      v: {
        deltaMinutes: number;
        tableTypeId: string | null;
        validityDays: number | null;
        reason: string;
      },
      actor: Actor,
    ) {
      await checkType(v.tableTypeId);
      return db.transaction(async (tx) => {
        const c = await lockCustomer(tx, customerId);
        const at = now();
        if (v.deltaMinutes > 0) {
          await grantLot(tx, {
            customerId: c.id,
            minutes: v.deltaMinutes,
            tableTypeId: v.tableTypeId,
            validityDays: v.validityDays,
            at,
            source: "adjustment",
            reason: v.reason,
            actorId: actor.userId,
          });
        } else {
          await removeMinutes(tx, {
            customerId: c.id,
            minutes: -v.deltaMinutes,
            tableTypeId: v.tableTypeId,
            at,
            reason: v.reason,
            actorId: actor.userId,
          });
        }
        await writeAudit(tx, {
          ...actor,
          entityType: "customer",
          entityId: c.id,
          action: "membership.adjust_minutes",
          after: v,
          reason: v.reason,
        });
        return { ok: true };
      });
    },

    /** Unused, unexpired minutes across all members. */
    async summary() {
      const at = now();
      const soon = new Date(at.getTime() + 7 * 86_400_000);
      const live = and(
        gt(freeMinuteLots.minutesRemaining, 0),
        or(isNull(freeMinuteLots.expiresAt), gt(freeMinuteLots.expiresAt, at)),
      );
      const [mins] = await db
        .select({
          m: sql<number>`coalesce(sum(${freeMinuteLots.minutesRemaining}), 0)::int`,
          members: sql<number>`count(distinct ${freeMinuteLots.customerId})::int`,
        })
        .from(freeMinuteLots)
        .where(live);
      const [expiring] = await db
        .select({ m: sql<number>`coalesce(sum(${freeMinuteLots.minutesRemaining}), 0)::int` })
        .from(freeMinuteLots)
        .where(and(live, lte(freeMinuteLots.expiresAt, soon)));
      return {
        membersWithMinutes: Number(mins?.members ?? 0),
        minutesOutstanding: Number(mins?.m ?? 0),
        minutesExpiringIn7Days: Number(expiring?.m ?? 0),
      };
    },

    expireNow: () => expireDueLots(db, now()),
  };
}

export type MembershipService = ReturnType<typeof createMembershipService>;
