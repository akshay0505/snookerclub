import { BillingError, businessDate, computeBill, type BillResult } from "@snooker/billing-engine";
import type { Db, Executor, Tx } from "../../db/client.js";
import { eq, sql } from "drizzle-orm";
import { counterOrders, type Bill, type PaymentMethod, type Role } from "../../db/schema.js";
import { conflict, forbidden, notFound, unprocessable } from "../../lib/errors.js";
import { runIdempotent, type IdempotencyRequest } from "../../lib/idempotency.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { catalogRepo } from "../catalog/catalog.repo.js";
import { customersRepo } from "../customers/customers.js";
import { settingsRepo } from "../settings/settings.repo.js";
import {
  engineInput,
  lineForWorker,
  loadSession,
  membershipMinutesFor,
  billResultFor,
  type LoadedSession,
} from "../sessions/billing-input.js";
import { assertEditable, assertVersion } from "../sessions/sessions.service.js";
import { sessionsRepo } from "../sessions/sessions.repo.js";
import { isDayClosed } from "../dashboard/closing.js";
import { deductStock, reverseStock } from "../stock/ledger.js";
import { chargeCredit, dueOf, lockCustomer, reverseBillCredit } from "../credit/credit-ledger.js";
import {
  applyFreeMinutePlan,
  restoreBillMinutes,
  reverseRecharge,
} from "../membership/minutes-ledger.js";
import { billsRepo } from "./bills.repo.js";

export interface PaymentInput {
  method: PaymentMethod;
  amountPaise: number;
  reference?: string | null;
}

export interface AdjustmentBody {
  amountPaise: number;
  reason: string;
}

/** Runs the engine and turns its errors into 422s. */
export function runEngine(fn: () => BillResult): BillResult {
  try {
    return fn();
  } catch (e) {
    if (e instanceof BillingError) throw unprocessable(e.code, e.message);
    throw e;
  }
}

export function checkPayments(total: number, list: PaymentInput[]) {
  const paid = list.reduce((s, p) => s + p.amountPaise, 0);
  if (paid !== total) {
    throw unprocessable("PAYMENT_MISMATCH", "Payments must add up exactly to the bill total", {
      totalPaise: total,
      paidPaise: paid,
    });
  }
}

export function checkAdjustmentAllowed(role: Role, adj: AdjustmentBody | null | undefined) {
  if (adj && adj.amountPaise !== 0 && role !== "admin") {
    throw forbidden("ADJUSTMENT_NOT_ALLOWED", "Only an admin can add an adjustment");
  }
}

/** Writes the bill, its lines and payments. Shared by session close, counter sale and counter tabs. */
export async function saveBill(
  tx: Tx,
  v: {
    result: BillResult;
    kind: "session" | "counter" | "recharge";
    sessionId: string | null;
    counterOrderId?: string | null;
    customerId: string | null;
    customerName: string | null;
    adjustmentReason: string | null;
    payments: PaymentInput[];
    at: Date;
    actor: Actor;
  },
): Promise<Bill> {
  const settings = await settingsRepo.get(tx);
  const n = await billsRepo.nextNumber(tx);
  const bill = await billsRepo.insert(tx, {
    billNumber: `${settings.billPrefix}-${String(n).padStart(5, "0")}`,
    sessionId: v.sessionId,
    counterOrderId: v.counterOrderId ?? null,
    customerId: v.customerId,
    customerName: v.customerName,
    kind: v.kind,
    subtotalPaise: v.result.subtotalPaise,
    adjustmentPaise: v.result.adjustmentPaise,
    adjustmentReason: v.result.adjustmentPaise ? v.adjustmentReason : null,
    totalPaise: v.result.totalPaise,
    status: "paid",
    businessDate: businessDate(v.at, settings.timezone, settings.businessDayCutoffHour),
    closedAt: v.at,
    closedBy: v.actor.userId,
    engineVersion: v.result.engineVersion,
  });
  await billsRepo.insertLines(
    tx,
    v.result.lines.map((l, i) => ({
      billId: bill.id,
      lineNo: i + 1,
      lineType: l.lineType,
      description: l.description,
      quantity: l.quantity,
      unitAmountPaise: l.unitAmountPaise,
      amountPaise: l.amountPaise,
      productId: l.productId,
      unitCostPaise: l.unitCostPaise,
      meta: l.meta,
    })),
  );
  await billsRepo.insertPayments(
    tx,
    v.payments.map((p) => ({
      billId: bill.id,
      method: p.method,
      amountPaise: p.amountPaise,
      reference: p.reference?.trim() || null,
      receivedBy: v.actor.userId,
      receivedAt: v.at,
    })),
  );
  // Pay later: the credit part goes on the customer's account, limit-checked, in this transaction.
  await chargeCredit(tx, {
    customerId: v.customerId,
    amountPaise: v.payments
      .filter((p) => p.method === "credit")
      .reduce((s, p) => s + p.amountPaise, 0),
    billId: bill.id,
    at: v.at,
    actorId: v.actor.userId,
  });
  return bill;
}

/** Plain JSON for a bill. Workers never see cost. */
export async function billViewOf(ex: Executor, bill: Bill, role: Role) {
  // Sequential on purpose: `ex` may be a transaction, and one connection runs one query at a time.
  const lines = await billsRepo.lines(ex, bill.id);
  const pays = await billsRepo.payments(ex, [bill.id]);
  const closedByName = await billsRepo.userName(ex, bill.closedBy);
  const reversedByName = await billsRepo.userName(ex, bill.reversedBy);
  // Admins are warned before reopening a bill on a day whose cash is already closed.
  const dayClosed = role === "admin" ? await isDayClosed(ex, bill.businessDate) : false;
  return {
    id: bill.id,
    billNumber: bill.billNumber,
    kind: bill.kind,
    status: bill.status,
    sessionId: bill.sessionId,
    counterOrderId: bill.counterOrderId,
    customerId: bill.customerId,
    customerName: bill.customerName,
    subtotalPaise: bill.subtotalPaise,
    adjustmentPaise: bill.adjustmentPaise,
    adjustmentReason: bill.adjustmentReason,
    totalPaise: bill.totalPaise,
    businessDate: bill.businessDate,
    closedAt: bill.closedAt.toISOString(),
    closedByName,
    engineVersion: bill.engineVersion,
    reversedAt: bill.reversedAt?.toISOString() ?? null,
    reversedByName,
    reverseReason: bill.reverseReason,
    dayClosed,
    lines: lines.map((l) => ({
      id: l.id,
      lineType: l.lineType,
      description: l.description,
      quantity: l.quantity,
      unitAmountPaise: l.unitAmountPaise,
      amountPaise: l.amountPaise,
      productId: l.productId,
      ...(role === "admin" ? { unitCostPaise: l.unitCostPaise } : {}),
      meta: role === "admin" ? l.meta : lineForWorker(l).meta,
    })),
    payments: pays.map(({ payment: p, receivedByName }) => ({
      id: p.id,
      method: p.method,
      amountPaise: p.amountPaise,
      reference: p.reference,
      receivedAt: p.receivedAt.toISOString(),
      receivedByName,
      reversedAt: p.reversedAt?.toISOString() ?? null,
    })),
  };
}

export function createBillingService(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  async function currentBusinessDate(ex: Executor, at: Date) {
    const s = await settingsRepo.get(ex);
    return businessDate(at, s.timezone, s.businessDayCutoffHour);
  }

  const billView = billViewOf;

  /**
   * A corrected end time, for a game that finished before staff could close it (the internet
   * was down, or they forgot). It becomes the end of the last stretch of play. It must be after
   * that stretch started, not in the future, at most 24 hours ago, and for a paused or stopped
   * game no later than when it was paused or stopped.
   */
  function checkEnd(loaded: LoadedSession, endedAt: Date, at: Date) {
    const last = loaded.segments.at(-1);
    if (!last) throw unprocessable("NO_SEGMENTS", "This session has no time to end");
    if (endedAt.getTime() > at.getTime() + 60_000)
      throw unprocessable("END_IN_FUTURE", "End time cannot be in the future");
    if (endedAt.getTime() <= last.startedAt.getTime())
      throw unprocessable(
        "END_BEFORE_START",
        `End time must be after play started on ${last.tableName}`,
        { lastStartedAt: last.startedAt.toISOString() },
      );
    if (endedAt.getTime() < at.getTime() - 24 * 3_600_000)
      throw unprocessable("END_TOO_OLD", "End time can be at most 24 hours ago");
    const s = loaded.session;
    if ((s.status === "paused" || s.status === "held") && last.endedAt && endedAt > last.endedAt)
      throw unprocessable(
        "END_AFTER_STOP",
        "The game was paused or stopped earlier. The end can only move earlier",
        { stoppedAt: last.endedAt.toISOString() },
      );
    return endedAt > at ? at : endedAt;
  }

  /** The session as if its last stretch ended at `endedAt`. */
  function endedAtTime(loaded: LoadedSession, endedAt: Date): LoadedSession {
    return {
      ...loaded,
      segments: loaded.segments.map((g, i) =>
        i === loaded.segments.length - 1 ? { ...g, endedAt } : g,
      ),
    };
  }

  return {
    async preview(
      sessionId: string,
      role: Role,
      adjustment?: AdjustmentBody | null,
      useMembership = false,
      endedAt?: Date,
    ) {
      checkAdjustmentAllowed(role, adjustment);
      const s = await sessionsRepo.find(db, sessionId);
      if (!s) throw notFound("Session");
      assertEditable(s);
      const at = now();
      let loaded = await loadSession(db, s, at);
      if (endedAt) loaded = endedAtTime(loaded, checkEnd(loaded, endedAt, at));
      const result = runEngine(() =>
        computeBill(engineInput(loaded, at, adjustment, useMembership)),
      );
      const available = membershipMinutesFor(loaded);
      // How many minutes applying the membership would cover, whether or not it is applied now.
      const usable = available
        ? useMembership
          ? result.freeMinutesUsed
          : runEngine(() => computeBill(engineInput(loaded, at, adjustment, true))).freeMinutesUsed
        : 0;
      const c = s.customerId ? await customersRepo.findById(db, s.customerId) : undefined;
      return {
        serverNow: at.toISOString(),
        version: s.version,
        customerName: loaded.customerName,
        /** Set only for a saved, active customer: the pay step offers credit only then. */
        credit: c?.isActive
          ? {
              customerId: c.id,
              customerName: c.name,
              duePaise: await dueOf(db, c.id),
              limitPaise: c.creditLimitPaise,
            }
          : null,
        /** Set when the customer has membership minutes for this table: the pay step offers them. */
        membership:
          c?.isActive && available > 0
            ? {
                customerId: c.id,
                availableMinutes: available,
                usableMinutes: usable,
                applied: useMembership,
              }
            : null,
        preview: billResultFor(role, result),
      };
    },

    async close(
      sessionId: string,
      v: {
        version: number;
        payments: PaymentInput[];
        adjustment?: AdjustmentBody | null;
        useMembership?: boolean;
        /** When play really ended, if earlier than now. Needs `endReason`. */
        endedAt?: Date;
        endReason?: string;
      },
      idem: IdempotencyRequest,
      actor: Actor,
      role: Role,
    ) {
      checkAdjustmentAllowed(role, v.adjustment);
      return runIdempotent(db, idem, 201, async (tx) => {
        const s = await sessionsRepo.find(tx, sessionId, true);
        if (!s) throw notFound("Session");
        assertEditable(s);
        assertVersion(s, v.version);
        const at = now();
        await sessionsRepo.endRunningSegment(tx, s.id, at);
        let endedAt = at;
        let endChange: { from: string; to: string; reason: string } | null = null;
        if (v.endedAt) {
          if (!v.endReason || v.endReason.trim().length < 3)
            throw unprocessable("REASON_REQUIRED", "Say why the end time is changed");
          const before = await loadSession(tx, s, at);
          const last = before.segments.at(-1)!;
          endedAt = checkEnd(before, v.endedAt, at);
          await sessionsRepo.setSegmentEnd(tx, last.id, endedAt);
          endChange = {
            from: (last.endedAt ?? at).toISOString(),
            to: endedAt.toISOString(),
            reason: v.endReason.trim(),
          };
        }
        // Lock the member first: their membership minutes are read and used under this lock.
        if (s.customerId) await lockCustomer(tx, s.customerId);
        const loaded = await loadSession(tx, s, at);
        const result = runEngine(() =>
          computeBill(engineInput(loaded, at, v.adjustment, v.useMembership ?? false)),
        );
        checkPayments(result.totalPaise, v.payments);

        const bill = await saveBill(tx, {
          result,
          kind: "session",
          sessionId: s.id,
          customerId: s.customerId,
          customerName: loaded.customerName,
          adjustmentReason: v.adjustment?.reason.trim() ?? null,
          payments: v.payments,
          at,
          actor,
        });
        await applyFreeMinutePlan(tx, result.freeMinutePlan, {
          billId: bill.id,
          at,
          actorId: actor.userId,
        });
        await sessionsRepo.update(tx, s.id, {
          status: "closed",
          endedAt,
          closedBy: actor.userId,
        });
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "session",
          entityId: s.id,
          action: "session.close",
          before: { status: s.status },
          after: {
            billId: bill.id,
            billNumber: bill.billNumber,
            totalPaise: bill.totalPaise,
            billedMinutes: result.time?.billedMinutes ?? 0,
            payments: v.payments.map((p) => ({ method: p.method, amountPaise: p.amountPaise })),
            adjustmentPaise: result.adjustmentPaise,
            ...(endChange ? { endTimeChanged: endChange } : {}),
          },
          reason:
            [
              result.adjustmentPaise ? v.adjustment?.reason : null,
              endChange ? `End time: ${endChange.reason}` : null,
            ]
              .filter(Boolean)
              .join(" · ") || null,
        });
        return { bill: await billView(tx, bill, role) };
      });
    },

    async counterSale(
      v: {
        items: { productId: string; quantity: number }[];
        payments: PaymentInput[];
        customerId?: string | null;
        customerName?: string | null;
        adjustment?: AdjustmentBody | null;
      },
      idem: IdempotencyRequest,
      actor: Actor,
      role: Role,
    ) {
      checkAdjustmentAllowed(role, v.adjustment);
      return runIdempotent(db, idem, 201, async (tx) => {
        const at = now();
        const ids = [...new Set(v.items.map((i) => i.productId))];
        const found = new Map((await catalogRepo.findProducts(tx, ids)).map((p) => [p.id, p]));
        const items = v.items.map((i) => {
          const p = found.get(i.productId);
          if (!p || !p.isActive)
            throw unprocessable(
              "UNKNOWN_PRODUCT",
              "A product in this sale does not exist or is not sold any more",
              { productId: i.productId },
            );
          return {
            productId: p.id,
            name: p.name,
            quantity: i.quantity,
            unitPricePaise: p.sellingPricePaise,
            unitCostPaise: p.costPricePaise,
          };
        });
        let customerName = v.customerName?.trim() || null;
        if (v.customerId) {
          const c = await customersRepo.findById(tx, v.customerId);
          if (!c?.isActive)
            throw unprocessable("UNKNOWN_CUSTOMER", "Customer not found or no longer active");
          customerName = c.name;
        }
        const result = runEngine(() =>
          computeBill({
            now: at,
            segments: [],
            rounding: null,
            items,
            adjustment: v.adjustment ?? null,
          }),
        );
        if (result.subtotalPaise === 0 && result.lines.length === 0)
          throw unprocessable("EMPTY_SALE", "Add at least one item");
        checkPayments(result.totalPaise, v.payments);

        const bill = await saveBill(tx, {
          result,
          kind: "counter",
          sessionId: null,
          customerId: v.customerId ?? null,
          customerName,
          adjustmentReason: v.adjustment?.reason.trim() ?? null,
          payments: v.payments,
          at,
          actor,
        });
        await deductStock(
          tx,
          items.map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            refType: "bill" as const,
            refId: bill.id,
          })),
          actor.userId,
        );
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "bill",
          entityId: bill.id,
          action: "bill.counter_sale",
          after: {
            billNumber: bill.billNumber,
            totalPaise: bill.totalPaise,
            items: items.map((i) => ({ name: i.name, quantity: i.quantity })),
          },
        });
        return { bill: await billView(tx, bill, role) };
      });
    },

    async listBills(
      f: { businessDate?: string; kind?: "session" | "counter"; customerId?: string },
      role: Role,
    ) {
      const today = await currentBusinessDate(db, now());
      const date = f.businessDate ?? today;
      if (role !== "admin" && date !== today) {
        throw forbidden("DATE_NOT_ALLOWED", "Workers can only see today's bills");
      }
      const rows = await billsRepo.list(db, {
        businessDate: date,
        kind: f.kind,
        customerId: f.customerId,
      });
      const pays = await billsRepo.payments(
        db,
        rows.map((r) => r.bill.id),
      );
      const methodsByBill = new Map<string, Set<string>>();
      let cashPaise = 0;
      let upiPaise = 0;
      let creditPaise = 0;
      for (const { payment: p } of pays) {
        if (!methodsByBill.has(p.billId)) methodsByBill.set(p.billId, new Set());
        methodsByBill.get(p.billId)!.add(p.method);
        if (!p.reversedAt) {
          if (p.method === "cash") cashPaise += p.amountPaise;
          if (p.method === "upi") upiPaise += p.amountPaise;
          if (p.method === "credit") creditPaise += p.amountPaise;
        }
      }
      const paid = rows.filter((r) => r.bill.status === "paid");
      // Memberships are prepaid minutes, shown apart from sales; their cash/UPI is still in the drawer.
      const sales = paid.filter((r) => r.bill.kind !== "recharge");
      const recharges = paid.filter((r) => r.bill.kind === "recharge");
      return {
        businessDate: date,
        isToday: date === today,
        summary: {
          billCount: paid.length,
          reversedCount: rows.length - paid.length,
          totalPaise: sales.reduce((s, r) => s + r.bill.totalPaise, 0),
          rechargePaise: recharges.reduce((s, r) => s + r.bill.totalPaise, 0),
          cashPaise,
          upiPaise,
          creditPaise,
        },
        items: rows.map(({ bill, tableName, closedByName }) => ({
          id: bill.id,
          billNumber: bill.billNumber,
          kind: bill.kind,
          status: bill.status,
          customerName: bill.customerName,
          tableName,
          totalPaise: bill.totalPaise,
          closedAt: bill.closedAt.toISOString(),
          closedByName,
          paymentMethods: [...(methodsByBill.get(bill.id) ?? [])],
        })),
      };
    },

    async getBill(id: string, role: Role) {
      const bill = await billsRepo.find(db, id);
      if (!bill) throw notFound("Bill");
      if (role !== "admin" && bill.businessDate !== (await currentBusinessDate(db, now()))) {
        throw forbidden("DATE_NOT_ALLOWED", "Workers can only see today's bills");
      }
      return { bill: await billView(db, bill, role) };
    },

    /** Admin only. Marks the bill reversed, reverses payments, returns the session for correction. */
    async reopen(id: string, reason: string, actor: Actor & { userId: string }, role: Role) {
      if (role !== "admin") throw forbidden();
      return db.transaction(async (tx) => {
        const bill = await billsRepo.find(tx, id, true);
        if (!bill) throw notFound("Bill");
        if (bill.status !== "paid")
          throw conflict("BILL_ALREADY_REVERSED", "This bill was already reopened");
        const at = now();
        let sessionStatus: string | null = null;
        if (bill.sessionId) {
          const s = await sessionsRepo.find(tx, bill.sessionId, true);
          if (s && s.status === "closed") {
            await sessionsRepo.update(tx, s.id, { status: "reopened", closedBy: null });
            sessionStatus = "reopened";
          }
        }
        if (bill.counterOrderId) {
          await tx
            .update(counterOrders)
            .set({
              status: "open",
              billId: null,
              closedAt: null,
              closedBy: null,
              version: sql`${counterOrders.version} + 1`,
              updatedAt: at,
            })
            .where(eq(counterOrders.id, bill.counterOrderId));
          sessionStatus = "tab reopened";
        }
        // A quick counter sale has nowhere to keep its items, so its stock comes back.
        // Session and tab bills keep their items attached, so their stock stays out.
        if (bill.kind === "counter" && !bill.counterOrderId) {
          await reverseStock(tx, "bill", bill.id, actor.userId, "bill reopened");
        }
        await reverseBillCredit(
          tx,
          bill.id,
          at,
          actor.userId,
          `Bill ${bill.billNumber} reopened: ${reason}`,
        );
        const restored =
          bill.kind === "recharge"
            ? (await reverseRecharge(tx, {
                billId: bill.id,
                at,
                actorId: actor.userId,
                reason: `Bill ${bill.billNumber} reopened: ${reason}`,
              }),
              [])
            : await restoreBillMinutes(tx, { billId: bill.id, at, actorId: actor.userId });
        await billsRepo.reverse(tx, bill.id, actor.userId, reason, at);
        // Closing never locks bills, but reopening one on a closed day changes that day's cash.
        const dayClosed = await isDayClosed(tx, bill.businessDate);
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "bill",
          entityId: bill.id,
          action: "bill.reopen",
          before: { status: "paid", billNumber: bill.billNumber, totalPaise: bill.totalPaise },
          after: {
            status: "reversed",
            sessionId: bill.sessionId,
            sessionStatus,
            freeMinutesRestored: restored,
            ...(dayClosed ? { closedDay: bill.businessDate } : {}),
          },
          reason,
        });
        const updated = (await billsRepo.find(tx, id))!;
        return {
          bill: await billView(tx, updated, role),
          sessionId: bill.sessionId,
          counterOrderId: bill.counterOrderId,
          /** Free minutes put back; `expired: true` means the lot had expired, so they expired again. */
          freeMinutesRestored: restored,
          /** Set when the bill's business day was already closed: its counted cash no longer matches. */
          closedDayWarning: dayClosed
            ? `${bill.businessDate} was already closed. Its day-end cash will no longer match; reopen and close that day again`
            : null,
        };
      });
    },
  };
}

export type BillingService = ReturnType<typeof createBillingService>;
