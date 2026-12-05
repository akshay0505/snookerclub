import { businessDate } from "@snooker/billing-engine";
import { and, asc, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { products, stockMovements, stockPurchases, users } from "../../db/schema.js";
import { notFound, unprocessable } from "../../lib/errors.js";
import { runIdempotent, type IdempotencyRequest } from "../../lib/idempotency.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { catalogRepo } from "../catalog/catalog.repo.js";
import { settingsRepo } from "../settings/settings.repo.js";
import { insertMovements, purchaseUnits, stockOf, stockStatus, unitCostPaise } from "./ledger.js";

export function createStockService(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  async function today() {
    const s = await settingsRepo.get(db);
    return businessDate(now(), s.timezone, s.businessDayCutoffHour);
  }

  async function lastPurchases(productIds: string[]) {
    if (!productIds.length)
      return new Map<
        string,
        { purchasedOn: string; boxes: number; totalUnits: number; costPerBoxPaise: number }
      >();
    const rows = await db
      .selectDistinctOn([stockPurchases.productId], {
        productId: stockPurchases.productId,
        purchasedOn: stockPurchases.purchasedOn,
        boxes: stockPurchases.boxes,
        totalUnits: stockPurchases.totalUnits,
        costPerBoxPaise: stockPurchases.costPerBoxPaise,
      })
      .from(stockPurchases)
      .where(inArray(stockPurchases.productId, productIds))
      .orderBy(
        stockPurchases.productId,
        desc(stockPurchases.purchasedOn),
        desc(stockPurchases.createdAt),
      );
    return new Map(rows.map((r) => [r.productId, r]));
  }

  async function inventory() {
    const list = await catalogRepo.listProducts(db, true);
    const ids = list.map((p) => p.id);
    const [stock, last] = await Promise.all([stockOf(db, ids), lastPurchases(ids)]);
    return list.map((p) => {
      const quantity = stock.get(p.id) ?? 0;
      return {
        id: p.id,
        name: p.name,
        category: p.category,
        unitLabel: p.unitLabel,
        isActive: p.isActive,
        trackStock: p.trackStock,
        unitsPerBox: p.unitsPerBox,
        lowStockLevel: p.lowStockLevel,
        costPricePaise: p.costPricePaise,
        sellingPricePaise: p.sellingPricePaise,
        quantity,
        status: stockStatus(p, quantity),
        lastPurchase: last.get(p.id) ?? null,
      };
    });
  }

  return {
    inventory,

    async lowStock() {
      return (await inventory()).filter(
        (p) => p.isActive && (p.status === "low" || p.status === "out"),
      );
    },

    async purchase(
      v: {
        productId: string;
        boxes: number;
        costPerBoxPaise: number;
        purchasedOn?: string;
        note?: string | null;
      },
      idem: IdempotencyRequest,
      actor: Actor,
    ) {
      return runIdempotent(db, idem, 201, async (tx) => {
        const p = await catalogRepo.findProduct(tx, v.productId, true);
        if (!p) throw notFound("Product");
        if (!p.trackStock)
          throw unprocessable(
            "STOCK_NOT_TRACKED",
            "Stock is not tracked for this product. Turn tracking on first",
          );
        const totalUnits = purchaseUnits(v.boxes, p.unitsPerBox);
        const purchasedOn = v.purchasedOn ?? (await today());
        const [purchase] = await tx
          .insert(stockPurchases)
          .values({
            productId: p.id,
            purchasedOn,
            boxes: v.boxes,
            unitsPerBoxAtPurchase: p.unitsPerBox,
            costPerBoxPaise: v.costPerBoxPaise,
            totalUnits,
            supplierNote: v.note?.trim() || null,
            createdBy: actor.userId,
          })
          .returning();
        await insertMovements(tx, [
          {
            productId: p.id,
            quantityDelta: totalUnits,
            reason: "purchase",
            refType: "purchase",
            refId: purchase!.id,
            createdBy: actor.userId,
          },
        ]);
        const newCost = unitCostPaise(v.costPerBoxPaise, p.unitsPerBox);
        await catalogRepo.updateProduct(tx, p.id, { costPricePaise: newCost });
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "product",
          entityId: p.id,
          action: "stock.purchase",
          before: { costPricePaise: p.costPricePaise },
          after: {
            productName: p.name,
            boxes: v.boxes,
            unitsPerBox: p.unitsPerBox,
            totalUnits,
            costPerBoxPaise: v.costPerBoxPaise,
            costPricePaise: newCost,
            purchasedOn,
          },
        });
        const stock = (await stockOf(tx, [p.id])).get(p.id) ?? 0;
        return {
          purchase: {
            id: purchase!.id,
            productId: p.id,
            productName: p.name,
            purchasedOn,
            boxes: v.boxes,
            unitsPerBox: p.unitsPerBox,
            totalUnits,
            costPerBoxPaise: v.costPerBoxPaise,
            unitCostPaise: newCost,
            note: purchase!.supplierNote,
          },
          quantity: stock,
        };
      });
    },

    async listPurchases(f: { productId?: string; from?: string; to?: string; limit: number }) {
      const where: SQL[] = [];
      if (f.productId) where.push(eq(stockPurchases.productId, f.productId));
      if (f.from) where.push(gte(stockPurchases.purchasedOn, f.from));
      if (f.to) where.push(lte(stockPurchases.purchasedOn, f.to));
      const rows = await db
        .select({ p: stockPurchases, productName: products.name, createdByName: users.name })
        .from(stockPurchases)
        .innerJoin(products, eq(products.id, stockPurchases.productId))
        .leftJoin(users, eq(users.id, stockPurchases.createdBy))
        .where(and(...where))
        .orderBy(desc(stockPurchases.purchasedOn), desc(stockPurchases.createdAt))
        .limit(f.limit);
      return rows.map(({ p, productName, createdByName }) => ({
        id: p.id,
        productId: p.productId,
        productName,
        purchasedOn: p.purchasedOn,
        boxes: p.boxes,
        unitsPerBox: p.unitsPerBoxAtPurchase,
        totalUnits: p.totalUnits,
        costPerBoxPaise: p.costPerBoxPaise,
        note: p.supplierNote,
        createdByName,
        createdAt: p.createdAt.toISOString(),
      }));
    },

    /**
     * Sets counted stock. A product with no movements yet gets an 'opening' movement of the count.
     * A product that already has movements is refused unless `force` with a reason; then the
     * movement is the difference, so the stock ends exactly at the count.
     */
    async opening(
      v: {
        counts: { productId: string; quantity: number }[];
        force?: boolean;
        reason?: string | null;
      },
      actor: Actor,
    ) {
      if (v.force && !(v.reason && v.reason.trim().length >= 3)) {
        throw unprocessable("REASON_REQUIRED", "Give a reason for replacing existing stock counts");
      }
      return db.transaction(async (tx) => {
        const ids = v.counts.map((c) => c.productId);
        if (new Set(ids).size !== ids.length)
          throw unprocessable("DUPLICATE_PRODUCT", "Each product may appear only once");
        const found = new Map((await catalogRepo.findProducts(tx, ids)).map((p) => [p.id, p]));
        const missing = ids.filter((id) => !found.get(id)?.trackStock);
        if (missing.length)
          throw unprocessable(
            "STOCK_NOT_TRACKED",
            "Some products do not exist or do not track stock",
            { productIds: missing },
          );

        // Lock the products so a sale cannot slip in between reading and writing.
        await tx
          .select({ id: products.id })
          .from(products)
          .where(inArray(products.id, ids))
          .orderBy(asc(products.id))
          .for("no key update");
        const withHistory = await tx
          .selectDistinct({ productId: stockMovements.productId })
          .from(stockMovements)
          .where(inArray(stockMovements.productId, ids));
        const hasHistory = new Set(withHistory.map((r) => r.productId));
        if (hasHistory.size && !v.force) {
          throw unprocessable(
            "STOCK_ALREADY_SET",
            "Some products already have stock history. Confirm to replace their counts",
            {
              productIds: [...hasHistory],
            },
          );
        }
        const current = await stockOf(tx, ids);
        const changes = v.counts.map((c) => ({ ...c, before: current.get(c.productId) ?? 0 }));
        await insertMovements(
          tx,
          changes.map((c) => ({
            productId: c.productId,
            quantityDelta: c.quantity - c.before,
            reason: "opening",
            refType: "opening",
            refId: null,
            note: hasHistory.has(c.productId) ? (v.reason?.trim() ?? null) : null,
            createdBy: actor.userId,
          })),
        );
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "stock",
          entityId: null,
          action: "stock.opening",
          after: {
            counts: changes.map((c) => ({
              productName: found.get(c.productId)!.name,
              before: c.before,
              counted: c.quantity,
            })),
          },
          reason: v.reason ?? null,
        });
        return { updated: changes.length };
      });
    },

    async adjust(v: { productId: string; quantityDelta: number; reason: string }, actor: Actor) {
      return db.transaction(async (tx) => {
        const p = await catalogRepo.findProduct(tx, v.productId, true);
        if (!p) throw notFound("Product");
        if (!p.trackStock)
          throw unprocessable("STOCK_NOT_TRACKED", "Stock is not tracked for this product");
        const before = (await stockOf(tx, [p.id])).get(p.id) ?? 0;
        await insertMovements(tx, [
          {
            productId: p.id,
            quantityDelta: v.quantityDelta,
            reason: "adjustment",
            refType: "adjustment",
            refId: null,
            note: v.reason,
            createdBy: actor.userId,
          },
        ]);
        await writeAudit(tx, {
          userId: actor.userId,
          requestId: actor.requestId,
          entityType: "product",
          entityId: p.id,
          action: "stock.adjustment",
          before: { productName: p.name, quantity: before },
          after: {
            productName: p.name,
            quantity: before + v.quantityDelta,
            quantityDelta: v.quantityDelta,
          },
          reason: v.reason,
        });
        return { productId: p.id, quantity: before + v.quantityDelta };
      });
    },

    /** One product's movements, newest first, with the running balance after each. */
    async movements(f: { productId: string; beforeId?: number; limit: number }) {
      const p = await catalogRepo.findProduct(db, f.productId);
      if (!p) throw notFound("Product");
      const ledger = db
        .select({
          id: stockMovements.id,
          quantityDelta: stockMovements.quantityDelta,
          reason: stockMovements.reason,
          refType: stockMovements.refType,
          refId: stockMovements.refId,
          note: stockMovements.note,
          createdAt: stockMovements.createdAt,
          createdBy: stockMovements.createdBy,
          balance:
            sql<number>`(sum(${stockMovements.quantityDelta}) over (order by ${stockMovements.id}))::int`.as(
              "balance",
            ),
        })
        .from(stockMovements)
        .where(eq(stockMovements.productId, f.productId))
        .as("ledger");
      const rows = await db
        .select({
          id: ledger.id,
          quantityDelta: ledger.quantityDelta,
          reason: ledger.reason,
          refType: ledger.refType,
          refId: ledger.refId,
          note: ledger.note,
          createdAt: ledger.createdAt,
          balance: ledger.balance,
          createdByName: users.name,
        })
        .from(ledger)
        .leftJoin(users, eq(users.id, ledger.createdBy))
        .where(f.beforeId ? sql`${ledger.id} < ${f.beforeId}` : undefined)
        .orderBy(desc(ledger.id))
        .limit(f.limit);
      const items = rows.map(({ createdByName, ...m }) => ({
        id: Number(m.id),
        quantityDelta: m.quantityDelta,
        reason: m.reason,
        refType: m.refType,
        refId: m.refId,
        note: m.note,
        balanceAfter: Number(m.balance),
        createdAt: new Date(m.createdAt as unknown as string).toISOString(),
        createdByName,
      }));
      const last = items.at(-1);
      return {
        product: { id: p.id, name: p.name, unitLabel: p.unitLabel },
        quantity: (await stockOf(db, [p.id])).get(p.id) ?? 0,
        items,
        nextCursor: items.length === f.limit && last ? String(last.id) : null,
      };
    },
  };
}

export type StockService = ReturnType<typeof createStockService>;
