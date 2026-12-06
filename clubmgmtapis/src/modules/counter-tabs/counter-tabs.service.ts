import { computeBill } from "@snooker/billing-engine";
import type { Db, Executor, Tx } from "../../db/client.js";
import type { CounterOrder, Role } from "../../db/schema.js";
import { conflict, forbidden, notFound, unprocessable } from "../../lib/errors.js";
import { runIdempotent, type IdempotencyRequest } from "../../lib/idempotency.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import {
  billViewOf,
  checkAdjustmentAllowed,
  checkPayments,
  runEngine,
  saveBill,
  type AdjustmentBody,
  type PaymentInput,
} from "../billing/billing.service.js";
import { billsRepo } from "../billing/bills.repo.js";
import { catalogRepo } from "../catalog/catalog.repo.js";
import { customersRepo } from "../customers/customers.js";
import { assertEditable as assertSessionEditable } from "../sessions/sessions.service.js";
import { sessionsRepo } from "../sessions/sessions.repo.js";
import { deductStock, moveStockRef, reverseStock, type SaleLine } from "../stock/ledger.js";
import { counterTabsRepo } from "./counter-tabs.repo.js";

const tabItemSale = (i: { id: string; productId: string; quantity: number }): SaleLine => ({
  productId: i.productId,
  quantity: i.quantity,
  refType: "tab_item",
  refId: i.id,
});

type ItemRows = Awaited<ReturnType<typeof counterTabsRepo.items>>;

function assertOpen(o: CounterOrder) {
  if (o.status === "paid") throw conflict("TAB_ALREADY_PAID", "This tab is already paid");
  if (o.status === "transferred")
    throw conflict("TAB_TRANSFERRED", "This tab was moved to a table");
  if (o.status === "void") throw conflict("TAB_VOID", "This tab was cancelled");
}

function assertVersion(o: CounterOrder, version: number | undefined) {
  if (version !== undefined && version !== o.version) {
    throw conflict("VERSION_MISMATCH", "Someone else changed this tab. Reload and try again", {
      currentVersion: o.version,
    });
  }
}

function tabView(
  o: CounterOrder,
  items: ItemRows,
  role: Role,
  createdByName: string | null = null,
) {
  const lines = items.map(({ item, addedByName }) => ({
    id: item.id,
    productId: item.productId,
    productName: item.productName,
    quantity: item.quantity,
    unitPricePaise: item.unitPricePaise,
    ...(role === "admin" ? { unitCostPaise: item.unitCostPaise } : {}),
    amountPaise: item.quantity * item.unitPricePaise,
    addedAt: item.addedAt.toISOString(),
    addedByName,
  }));
  return {
    id: o.id,
    status: o.status,
    version: o.version,
    customerId: o.customerId,
    customerName: o.customerName,
    billId: o.billId,
    transferredSessionId: o.transferredSessionId,
    voidReason: o.voidReason,
    createdAt: o.createdAt.toISOString(),
    createdByName,
    closedAt: o.closedAt?.toISOString() ?? null,
    items: lines,
    itemCount: lines.reduce((n, l) => n + l.quantity, 0),
    totalPaise: lines.reduce((n, l) => n + l.amountPaise, 0),
  };
}

export function createCounterTabsService(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  async function load(ex: Executor, id: string, role: Role) {
    const o = await counterTabsRepo.find(ex, id);
    if (!o) throw notFound("Tab");
    const [items, createdByName] = await Promise.all([
      counterTabsRepo.items(ex, id),
      userName(ex, o.createdBy),
    ]);
    return { tab: tabView(o, items, role, createdByName) };
  }

  const userName = (ex: Executor, id: string | null) => billsRepo.userName(ex, id);

  /** Product rows priced from the server's list, never from the client. */
  async function priced(ex: Executor, items: { productId: string; quantity: number }[]) {
    const found = new Map(
      (await catalogRepo.findProducts(ex, [...new Set(items.map((i) => i.productId))])).map((p) => [
        p.id,
        p,
      ]),
    );
    return items.map((i) => {
      const p = found.get(i.productId);
      if (!p || !p.isActive)
        throw unprocessable("UNKNOWN_PRODUCT", "A product does not exist or is not sold any more", {
          productId: i.productId,
        });
      return {
        productId: p.id,
        productName: p.name,
        quantity: i.quantity,
        unitPricePaise: p.sellingPricePaise,
        unitCostPaise: p.costPricePaise,
      };
    });
  }

  async function mutate(
    id: string,
    actor: Actor,
    role: Role,
    action: string,
    fn: (
      tx: Tx,
      o: CounterOrder,
    ) => Promise<{ before?: unknown; after?: unknown; reason?: string | null } | void>,
  ) {
    await db.transaction(async (tx) => {
      const o = await counterTabsRepo.find(tx, id, true);
      if (!o) throw notFound("Tab");
      const audit = (await fn(tx, o)) ?? {};
      await writeAudit(tx, {
        userId: actor.userId,
        requestId: actor.requestId,
        entityType: "counter_tab",
        entityId: id,
        action,
        before: audit.before,
        after: audit.after,
        reason: audit.reason ?? null,
      });
    });
    return load(db, id, role);
  }

  return {
    view: (id: string, role: Role) => load(db, id, role),

    async listOpen(role: Role) {
      const rows = await counterTabsRepo.listByStatus(db, "open");
      const items = await Promise.all(
        rows.map(async ({ order, createdByName }) =>
          tabView(order, await counterTabsRepo.items(db, order.id), role, createdByName),
        ),
      );
      return { items };
    },

    async create(
      v: {
        customerId?: string | null;
        customerName?: string | null;
        items?: { productId: string; quantity: number }[];
      },
      actor: Actor,
      role: Role,
    ) {
      const id = await db.transaction(async (tx) => {
        let name = v.customerName?.trim() || null;
        if (v.customerId) {
          const c = await customersRepo.findById(tx, v.customerId);
          if (!c?.isActive)
            throw unprocessable("UNKNOWN_CUSTOMER", "Customer not found or no longer active");
          name = c.name;
        }
        if (!name)
          throw unprocessable(
            "NAME_REQUIRED",
            "Give the tab a customer name so it can be found later",
          );
        const rows = await priced(tx, v.items ?? []);
        const o = await counterTabsRepo.insert(tx, {
          customerId: v.customerId ?? null,
          customerName: name,
          createdBy: actor.userId,
        });
        const inserted = await counterTabsRepo.insertItems(
          tx,
          rows.map((r) => ({ ...r, orderId: o.id, addedBy: actor.userId })),
        );
        await deductStock(tx, inserted.map(tabItemSale), actor.userId);
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "counter_tab",
          entityId: o.id,
          action: "counter_tab.open",
          after: {
            customerName: name,
            items: rows.map((r) => ({ productName: r.productName, quantity: r.quantity })),
          },
        });
        return o.id;
      });
      return load(db, id, role);
    },

    addItem(id: string, v: { productId: string; quantity: number }, actor: Actor, role: Role) {
      return mutate(id, actor, role, "counter_tab.item_add", async (tx, o) => {
        assertOpen(o);
        const [row] = await priced(tx, [v]);
        const inserted = await counterTabsRepo.insertItems(tx, [
          { ...row!, orderId: o.id, addedBy: actor.userId },
        ]);
        await deductStock(tx, inserted.map(tabItemSale), actor.userId);
        await counterTabsRepo.update(tx, o.id, {});
        return {
          after: {
            productName: row!.productName,
            quantity: row!.quantity,
            unitPricePaise: row!.unitPricePaise,
          },
        };
      });
    },

    removeItem(id: string, itemId: string, actor: Actor, role: Role) {
      return mutate(id, actor, role, "counter_tab.item_remove", async (tx, o) => {
        assertOpen(o);
        const item = await counterTabsRepo.findItem(tx, o.id, itemId);
        if (!item) throw notFound("Item");
        await counterTabsRepo.deleteItem(tx, item.id);
        await reverseStock(tx, "tab_item", item.id, actor.userId, "item removed");
        await counterTabsRepo.update(tx, o.id, {});
        return {
          before: {
            productName: item.productName,
            quantity: item.quantity,
            unitPricePaise: item.unitPricePaise,
          },
        };
      });
    },

    /** Cancel a tab. Anyone may cancel an empty tab; one with items needs an admin and a reason. */
    cancel(id: string, v: { reason?: string | null }, actor: Actor, role: Role) {
      return mutate(id, actor, role, "counter_tab.void", async (tx, o) => {
        assertOpen(o);
        const items = await counterTabsRepo.items(tx, o.id);
        if (items.length) {
          if (role !== "admin")
            throw forbidden(
              "TAB_HAS_ITEMS",
              "Only an admin can cancel a tab that has items. Remove the items first",
            );
          if (!v.reason || v.reason.trim().length < 3)
            throw unprocessable("REASON_REQUIRED", "Please give a reason");
        }
        for (const { item } of items) {
          await reverseStock(tx, "tab_item", item.id, actor.userId, "tab cancelled");
        }
        await counterTabsRepo.update(tx, o.id, {
          status: "void",
          voidReason: v.reason?.trim() || null,
          closedAt: now(),
          closedBy: actor.userId,
        });
        return {
          before: { status: "open", itemCount: items.length },
          after: { status: "void" },
          reason: v.reason ?? null,
        };
      });
    },

    /**
     * Moves every item onto a running table session, keeping the prices they were added at.
     * The customer then pays one combined bill when the table closes.
     */
    async transfer(
      id: string,
      v: { sessionId: string; version?: number },
      actor: Actor,
      role: Role,
    ) {
      await db.transaction(async (tx) => {
        const o = await counterTabsRepo.find(tx, id, true);
        if (!o) throw notFound("Tab");
        assertOpen(o);
        assertVersion(o, v.version);
        const s = await sessionsRepo.find(tx, v.sessionId, true);
        if (!s) throw unprocessable("UNKNOWN_SESSION", "That table session does not exist");
        assertSessionEditable(s);
        const items = await counterTabsRepo.items(tx, o.id);
        if (!items.length) throw unprocessable("EMPTY_TAB", "This tab has no items to move");

        for (const { item } of items) {
          const moved = await sessionsRepo.insertItem(tx, {
            sessionId: s.id,
            productId: item.productId,
            productName: item.productName,
            quantity: item.quantity,
            unitPricePaise: item.unitPricePaise,
            unitCostPaise: item.unitCostPaise,
            addedBy: item.addedBy,
            addedAt: item.addedAt,
            sourceCounterOrderId: o.id,
          });
          // Already deducted when it went on the tab: re-point the sale, stock is unchanged.
          await moveStockRef(
            tx,
            { refType: "tab_item", refId: item.id },
            { refType: "session_item", refId: moved.id },
            actor.userId,
          );
        }
        if (!s.customerId && !s.walkInName && !o.customerId) {
          await sessionsRepo.update(tx, s.id, { walkInName: o.customerName });
        } else if (!s.customerId && !s.walkInName && o.customerId) {
          await sessionsRepo.update(tx, s.id, { customerId: o.customerId });
        } else {
          await sessionsRepo.update(tx, s.id, {});
        }
        await counterTabsRepo.update(tx, o.id, {
          status: "transferred",
          transferredSessionId: s.id,
          closedAt: now(),
          closedBy: actor.userId,
        });

        const moved = items.map(({ item }) => ({
          productName: item.productName,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
        }));
        const base = { userId: actor.userId, requestId: actor.requestId };
        await writeAudit(tx, {
          ...base,
          entityType: "counter_tab",
          entityId: o.id,
          action: "counter_tab.transfer",
          after: { sessionId: s.id, items: moved },
        });
        await writeAudit(tx, {
          ...base,
          entityType: "session",
          entityId: s.id,
          action: "session.items_from_tab",
          after: { counterTabId: o.id, customerName: o.customerName, items: moved },
        });
      });
      return { ...(await load(db, id, role)), sessionId: v.sessionId };
    },

    /** Pays the tab: one counter bill, same rules as a quick counter sale. */
    async close(
      id: string,
      v: {
        version: number;
        payments: PaymentInput[];
        adjustment?: AdjustmentBody | null;
        customerId?: string | null;
      },
      idem: IdempotencyRequest,
      actor: Actor,
      role: Role,
    ) {
      checkAdjustmentAllowed(role, v.adjustment);
      return runIdempotent(db, idem, 201, async (tx) => {
        const o = await counterTabsRepo.find(tx, id, true);
        if (!o) throw notFound("Tab");
        assertOpen(o);
        assertVersion(o, v.version);
        const items = await counterTabsRepo.items(tx, o.id);
        if (!items.length)
          throw unprocessable("EMPTY_TAB", "This tab has no items. Cancel it instead");
        const at = now();
        // A customer picked at payment becomes the tab's customer, so credit can go on their account.
        let customerId = o.customerId;
        let customerName = o.customerName;
        if (v.customerId && v.customerId !== o.customerId) {
          const c = await customersRepo.findById(tx, v.customerId);
          if (!c?.isActive)
            throw unprocessable("UNKNOWN_CUSTOMER", "Customer not found or no longer active");
          customerId = c.id;
          customerName = c.name;
          await counterTabsRepo.update(tx, o.id, { customerId, customerName });
          await writeAudit(tx, {
            userId: actor.userId,
            requestId: actor.requestId,
            entityType: "counter_tab",
            entityId: o.id,
            action: "counter_tab.customer_change",
            before: { customerId: o.customerId, customerName: o.customerName },
            after: { customerId, customerName },
          });
        }
        const result = runEngine(() =>
          computeBill({
            now: at,
            segments: [],
            rounding: null,
            adjustment: v.adjustment ?? null,
            items: items.map(({ item }) => ({
              productId: item.productId,
              name: item.productName,
              quantity: item.quantity,
              unitPricePaise: item.unitPricePaise,
              unitCostPaise: item.unitCostPaise,
            })),
          }),
        );
        checkPayments(result.totalPaise, v.payments);
        const bill = await saveBill(tx, {
          result,
          kind: "counter",
          sessionId: null,
          counterOrderId: o.id,
          customerId,
          customerName,
          adjustmentReason: v.adjustment?.reason.trim() ?? null,
          payments: v.payments,
          at,
          actor,
        });
        await counterTabsRepo.update(tx, o.id, {
          status: "paid",
          billId: bill.id,
          closedAt: at,
          closedBy: actor.userId,
        });
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "counter_tab",
          entityId: o.id,
          action: "counter_tab.pay",
          after: { billId: bill.id, billNumber: bill.billNumber, totalPaise: bill.totalPaise },
        });
        return { bill: await billViewOf(tx, bill, role) };
      });
    },
  };
}

export type CounterTabsService = ReturnType<typeof createCounterTabsService>;
