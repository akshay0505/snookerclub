import type { Db, Tx } from "../../db/client.js";
import type { Role, Session } from "../../db/schema.js";
import { isUniqueViolation } from "../../lib/db-errors.js";
import { conflict, forbidden, notFound, unprocessable } from "../../lib/errors.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { catalogRepo } from "../catalog/catalog.repo.js";
import { customersRepo } from "../customers/customers.js";
import { loadSession, sessionView } from "./billing-input.js";
import { ruleAppliesAt } from "@snooker/billing-engine";
import { activeDiscountRules } from "../discounts/discounts.rules.js";
import { settingsRepo } from "../settings/settings.repo.js";
import { deductStock, reverseStock } from "../stock/ledger.js";
import { sessionReport } from "./session-report.js";
import { sessionsRepo } from "./sessions.repo.js";

const MAX_BACKDATE_MS = 12 * 3_600_000;
const CLOCK_SKEW_MS = 60_000;
const LIVE_UNIQUE = "sessions_one_live_per_table_uq";

export const tableBusy = () => conflict("TABLE_BUSY", "This table already has a running session");

/** Throws the right 409 when a session can no longer be changed. */
export function assertEditable(s: Session) {
  if (s.status === "closed")
    throw conflict("SESSION_ALREADY_CLOSED", "This session is already closed");
  if (s.status === "void") throw conflict("SESSION_VOID", "This session was voided");
}

export function assertVersion(s: Session, version: number | undefined) {
  if (version !== undefined && version !== s.version) {
    throw conflict("VERSION_MISMATCH", "Someone else changed this session. Reload and try again", {
      currentVersion: s.version,
    });
  }
}

export function createSessionsService(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  /** Locks the session row for the rest of the transaction. */
  async function lock(tx: Tx, id: string): Promise<Session> {
    const s = await sessionsRepo.find(tx, id, true);
    if (!s) throw notFound("Session");
    return s;
  }

  /** Rate in force at `at`; for a start earlier than any rate, the first rate ever set. */
  async function rateFor(tx: Tx, tableTypeId: string, at: Date): Promise<number> {
    const rate =
      (await catalogRepo.rateAt(tx, tableTypeId, at)) ??
      (await catalogRepo.firstRate(tx, tableTypeId));
    if (rate === undefined)
      throw unprocessable("NO_RATE", "This table type has no rate yet. Ask an admin to set one");
    return rate;
  }

  async function view(id: string, role: Role) {
    const s = await sessionsRepo.find(db, id);
    if (!s) throw notFound("Session");
    const at = now();
    return {
      serverNow: at.toISOString(),
      session: sessionView(await loadSession(db, s, at), role, at),
    };
  }

  /** Wraps a mutation: lock, run, audit, translate the one-live-session constraint into 409. */
  async function mutate(
    id: string,
    actor: Actor,
    role: Role,
    action: string,
    fn: (
      tx: Tx,
      s: Session,
      at: Date,
    ) => Promise<{ before?: unknown; after?: unknown; reason?: string } | void>,
  ) {
    try {
      await db.transaction(async (tx) => {
        const s = await lock(tx, id);
        const at = now();
        const audit = (await fn(tx, s, at)) ?? {};
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "session",
          entityId: id,
          action,
          before: audit.before,
          after: audit.after,
          reason: audit.reason ?? null,
        });
      });
    } catch (e) {
      if (isUniqueViolation(e, LIVE_UNIQUE)) throw tableBusy();
      throw e;
    }
    return view(id, role);
  }

  return {
    view,

    /** Every session in a range of business days, with its bill broken into columns. */
    report: (f: { from?: string; to?: string }, role: Role) => sessionReport(db, now(), f, role),

    async start(
      v: {
        tableId: string;
        customerId?: string | null;
        walkInName?: string | null;
        startedAt?: Date;
      },
      actor: Actor,
      role: Role,
    ) {
      const at = now();
      const startedAt = v.startedAt ?? at;
      if (startedAt.getTime() > at.getTime() + CLOCK_SKEW_MS)
        throw unprocessable("START_IN_FUTURE", "Start time cannot be in the future");
      if (startedAt.getTime() < at.getTime() - MAX_BACKDATE_MS)
        throw unprocessable("START_TOO_OLD", "Start time can be at most 12 hours ago");
      const effectiveStart = startedAt > at ? at : startedAt;

      let id: string;
      try {
        id = await db.transaction(async (tx) => {
          const table = await catalogRepo.findTable(tx, v.tableId, true);
          if (!table || !table.isActive)
            throw unprocessable("UNKNOWN_TABLE", "This table does not exist or is not in use");
          if (await sessionsRepo.liveSessionOnTable(tx, table.id)) throw tableBusy();
          if (v.customerId && !(await customersRepo.findById(tx, v.customerId))?.isActive)
            throw unprocessable("UNKNOWN_CUSTOMER", "Customer not found or no longer active");
          const rate = await rateFor(tx, table.tableTypeId, effectiveStart);

          const s = await sessionsRepo.insert(tx, {
            tableId: table.id,
            customerId: v.customerId ?? null,
            walkInName: v.customerId ? null : v.walkInName?.trim() || null,
            status: "open",
            startedAt: effectiveStart,
            createdBy: actor.userId,
          });
          await sessionsRepo.insertSegment(tx, {
            sessionId: s.id,
            tableId: table.id,
            tableTypeId: table.tableTypeId,
            ratePerHourPaise: rate,
            startedAt: effectiveStart,
          });
          await writeAudit(tx, {
            userId: actor.userId,
            requestId: actor.requestId,
            entityType: "session",
            entityId: s.id,
            action: "session.start",
            after: {
              tableId: table.id,
              tableName: table.name,
              startedAt: effectiveStart.toISOString(),
              ratePerHourPaise: rate,
              customerId: s.customerId,
              walkInName: s.walkInName,
            },
          });
          return s.id;
        });
      } catch (e) {
        if (isUniqueViolation(e, LIVE_UNIQUE)) throw tableBusy();
        throw e;
      }
      return view(id, role);
    },

    pause(id: string, version: number | undefined, actor: Actor, role: Role) {
      return mutate(id, actor, role, "session.pause", async (tx, s, at) => {
        assertEditable(s);
        assertVersion(s, version);
        if (s.status !== "open")
          throw conflict("NOT_RUNNING", "Only a running session can be paused");
        await sessionsRepo.endRunningSegment(tx, s.id, at);
        await sessionsRepo.update(tx, s.id, { status: "paused" });
        return { after: { pausedAt: at.toISOString() } };
      });
    },

    /**
     * Carry on playing. A paused game carries on at its own table; a held game carries on at
     * `tableId` (any free table, its own rate from now), or its last table when none is given.
     */
    resume(id: string, v: { version?: number; tableId?: string }, actor: Actor, role: Role) {
      return mutate(id, actor, role, "session.resume", async (tx, s, at) => {
        assertEditable(s);
        assertVersion(s, v.version);
        if (s.status !== "paused" && s.status !== "held")
          throw conflict("NOT_PAUSED", "Only a paused or stopped game can be carried on");
        if (s.status === "paused" && v.tableId && v.tableId !== s.tableId)
          throw unprocessable("MOVE_FIRST", "Move the session to change its table");
        const table = await catalogRepo.findTable(tx, v.tableId ?? s.tableId, true);
        if (!table?.isActive)
          throw unprocessable(
            "TABLE_INACTIVE",
            s.status === "held"
              ? "This table does not exist or is not in use. Pick another table"
              : "This table is no longer in use. Move the session first",
          );
        if (s.status === "held" && (await sessionsRepo.liveSessionOnTable(tx, table.id)))
          throw tableBusy();
        const rate = await rateFor(tx, table.tableTypeId, at);
        await sessionsRepo.insertSegment(tx, {
          sessionId: s.id,
          tableId: table.id,
          tableTypeId: table.tableTypeId,
          ratePerHourPaise: rate,
          startedAt: at,
        });
        await sessionsRepo.update(tx, s.id, { status: "open", tableId: table.id });
        return {
          before: { status: s.status, tableId: s.tableId },
          after: {
            resumedAt: at.toISOString(),
            tableId: table.id,
            tableName: table.name,
            ratePerHourPaise: rate,
          },
        };
      });
    },

    /**
     * Stop for now, pay later: the clock stops and the table is freed for others. The time and
     * items so far wait unpaid in the stopped list until the game carries on or is closed.
     */
    hold(id: string, version: number | undefined, actor: Actor, role: Role) {
      return mutate(id, actor, role, "session.hold", async (tx, s, at) => {
        assertEditable(s);
        assertVersion(s, version);
        if (s.status !== "open" && s.status !== "paused")
          throw conflict("NOT_ON_TABLE", "Only a game on a table can be stopped for later");
        await sessionsRepo.endRunningSegment(tx, s.id, at);
        await sessionsRepo.update(tx, s.id, { status: "held" });
        return {
          before: { status: s.status },
          after: { status: "held", heldAt: at.toISOString() },
        };
      });
    },

    move(id: string, v: { tableId: string; version?: number }, actor: Actor, role: Role) {
      return mutate(id, actor, role, "session.move", async (tx, s, at) => {
        assertEditable(s);
        assertVersion(s, v.version);
        if (s.status === "reopened")
          throw unprocessable("SESSION_REOPENED", "A reopened session cannot be moved");
        if (s.status === "held")
          throw unprocessable("SESSION_HELD", "Carry the game on at a table instead");
        if (v.tableId === s.tableId)
          throw unprocessable("SAME_TABLE", "The session is already on this table");
        const target = await catalogRepo.findTable(tx, v.tableId, true);
        if (!target || !target.isActive)
          throw unprocessable("UNKNOWN_TABLE", "This table does not exist or is not in use");
        if (await sessionsRepo.liveSessionOnTable(tx, target.id)) throw tableBusy();
        const from = await catalogRepo.findTable(tx, s.tableId);
        let rate: number | null = null;
        if (s.status === "open") {
          rate = await rateFor(tx, target.tableTypeId, at);
          await sessionsRepo.endRunningSegment(tx, s.id, at);
          await sessionsRepo.insertSegment(tx, {
            sessionId: s.id,
            tableId: target.id,
            tableTypeId: target.tableTypeId,
            ratePerHourPaise: rate,
            startedAt: at,
          });
        }
        await sessionsRepo.update(tx, s.id, { tableId: target.id });
        return {
          before: { tableId: s.tableId, tableName: from?.name },
          after: {
            tableId: target.id,
            tableName: target.name,
            movedAt: at.toISOString(),
            ratePerHourPaise: rate,
          },
        };
      });
    },

    /**
     * Who pays this table. Often decided at the end ("the loser pays"), so it can change any
     * time before close. Membership minutes and credit then follow the new customer.
     */
    setCustomer(
      id: string,
      v: { customerId: string | null; walkInName: string | null; version?: number },
      actor: Actor,
      role: Role,
    ) {
      return mutate(id, actor, role, "session.customer_change", async (tx, s) => {
        assertEditable(s);
        assertVersion(s, v.version);
        if (v.customerId && !(await customersRepo.findById(tx, v.customerId))?.isActive)
          throw unprocessable("UNKNOWN_CUSTOMER", "Customer not found or no longer active");
        const next = {
          customerId: v.customerId,
          walkInName: v.customerId ? null : v.walkInName?.trim() || null,
        };
        await sessionsRepo.update(tx, s.id, next);
        return {
          before: { customerId: s.customerId, walkInName: s.walkInName },
          after: next,
        };
      });
    },

    editStartTime(
      id: string,
      v: { startedAt: Date; reason: string; version: number },
      actor: Actor,
      role: Role,
    ) {
      return mutate(id, actor, role, "session.start_time_edit", async (tx, s, at) => {
        assertEditable(s);
        assertVersion(s, v.version);
        const segments = await sessionsRepo.segments(tx, s.id);
        const first = segments[0];
        if (!first) throw unprocessable("NO_SEGMENTS", "This session has no time to edit");
        const limit = first.endedAt ?? at;
        if (v.startedAt.getTime() > at.getTime())
          throw unprocessable("START_IN_FUTURE", "Start time cannot be in the future");
        if (v.startedAt.getTime() >= limit.getTime()) {
          throw unprocessable(
            "START_AFTER_SEGMENT_END",
            "Start time must be before the end of the first stretch of play",
          );
        }
        if (v.startedAt.getTime() < at.getTime() - 24 * 3_600_000)
          throw unprocessable("START_TOO_OLD", "Start time can be at most 24 hours ago");
        await sessionsRepo.setSegmentStart(tx, first.id, v.startedAt);
        await sessionsRepo.update(tx, s.id, { startedAt: v.startedAt });
        return {
          before: { startedAt: s.startedAt.toISOString() },
          after: { startedAt: v.startedAt.toISOString() },
          reason: v.reason,
        };
      });
    },

    addItem(id: string, v: { productId: string; quantity: number }, actor: Actor, role: Role) {
      return mutate(id, actor, role, "session.item_add", async (tx, s) => {
        assertEditable(s);
        const p = await catalogRepo.findProduct(tx, v.productId);
        if (!p || !p.isActive)
          throw unprocessable(
            "UNKNOWN_PRODUCT",
            "This product does not exist or is not sold any more",
          );
        const item = await sessionsRepo.insertItem(tx, {
          sessionId: s.id,
          productId: p.id,
          productName: p.name,
          quantity: v.quantity,
          unitPricePaise: p.sellingPricePaise,
          unitCostPaise: p.costPricePaise,
          addedBy: actor.userId,
        });
        await deductStock(
          tx,
          [{ productId: p.id, quantity: v.quantity, refType: "session_item", refId: item.id }],
          actor.userId,
        );
        await sessionsRepo.update(tx, s.id, {});
        return {
          after: {
            itemId: item.id,
            productId: p.id,
            productName: p.name,
            quantity: v.quantity,
            unitPricePaise: p.sellingPricePaise,
          },
        };
      });
    },

    removeItem(id: string, itemId: string, actor: Actor, role: Role) {
      return mutate(id, actor, role, "session.item_remove", async (tx, s) => {
        assertEditable(s);
        const item = await sessionsRepo.findItem(tx, s.id, itemId);
        if (!item) throw notFound("Item");
        await sessionsRepo.deleteItem(tx, item.id);
        await reverseStock(tx, "session_item", item.id, actor.userId, "item removed");
        await sessionsRepo.update(tx, s.id, {});
        return {
          before: {
            itemId: item.id,
            productName: item.productName,
            quantity: item.quantity,
            unitPricePaise: item.unitPricePaise,
          },
        };
      });
    },

    void(id: string, v: { reason: string; version?: number }, actor: Actor, role: Role) {
      if (role !== "admin") throw forbidden();
      return mutate(id, actor, role, "session.void", async (tx, s, at) => {
        assertEditable(s);
        assertVersion(s, v.version);
        await sessionsRepo.endRunningSegment(tx, s.id, at);
        for (const { item } of await sessionsRepo.items(tx, s.id)) {
          await reverseStock(tx, "session_item", item.id, actor.userId, "session voided");
        }
        await sessionsRepo.update(tx, s.id, { status: "void", endedAt: at, voidReason: v.reason });
        return { before: { status: s.status }, after: { status: "void" }, reason: v.reason };
      });
    },

    async list(status: "reopened" | "held", role: Role) {
      const at = now();
      const rows = await sessionsRepo.listByStatus(db, [status]);
      const items = await Promise.all(
        rows.map(async (s) => sessionView(await loadSession(db, s, at), role, at)),
      );
      return { serverNow: at.toISOString(), items };
    },

    /** The table board: every active table and its live session, if any. */
    async board(role: Role) {
      const at = now();
      const [tables, live] = await Promise.all([
        catalogRepo.listTables(db, false),
        sessionsRepo.listByStatus(db, ["open", "paused"]),
      ]);
      const types = new Map((await catalogRepo.listTableTypes(db)).map((t) => [t.id, t]));
      const byTable = new Map(live.map((s) => [s.tableId, s]));
      const rules = await activeDiscountRules(db);
      const { timezone } = await settingsRepo.get(db);
      const rows = await Promise.all(
        tables.map(async ({ table, typeName }) => {
          const s = byTable.get(table.id);
          const type = types.get(table.tableTypeId);
          const ratePerHourPaise = (await catalogRepo.rateAt(db, table.tableTypeId, at)) ?? null;
          let session = null;
          if (s) {
            const v = sessionView(await loadSession(db, s, at), role, at);
            session = {
              id: v.id,
              status: v.status,
              version: v.version,
              customerName: v.customerName,
              startedAt: v.startedAt,
              segments: v.segments,
              rounding: v.rounding,
              itemCount: v.items.reduce((n, i) => n + i.quantity, 0),
              itemsTotalPaise: v.estimate?.itemsTotalPaise ?? 0,
              tableChargePaise: v.estimate?.tableChargePaise ?? 0,
              discountPaise: v.estimate?.discountPaise ?? 0,
              /** Member badge: membership minutes usable on this table, applied only at close. */
              membershipMinutes: v.membershipMinutes,
              billedMinutes: v.estimate?.time?.billedMinutes ?? 0,
              actualSeconds: v.estimate?.time?.actualSeconds ?? 0,
              totalPaise: v.estimate?.totalPaise ?? 0,
            };
          }
          return {
            id: table.id,
            name: table.name,
            tableTypeId: table.tableTypeId,
            tableTypeName: typeName,
            ratePerHourPaise,
            /** Names of offers running on this table right now (no values: fine for workers). */
            offerNames: rules
              .filter((r) =>
                ruleAppliesAt(r, at, timezone, {
                  tableId: table.id,
                  tableTypeId: table.tableTypeId,
                }),
              )
              .map((r) => r.name),
            rounding: type
              ? {
                  stepMinutes: type.roundingStepMinutes,
                  mode: type.roundingMode,
                  minChargeMinutes: type.minChargeMinutes,
                }
              : null,
            session,
          };
        }),
      );
      return { serverNow: at.toISOString(), tables: rows };
    },
  };
}

export type SessionsService = ReturnType<typeof createSessionsService>;
