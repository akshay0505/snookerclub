import { roundDiv } from "@snooker/billing-engine";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import {
  products,
  productStock,
  stockMovements,
  type StockReason,
  type StockRefType,
} from "../../db/schema.js";
import { unprocessable } from "../../lib/errors.js";
import { settingsRepo } from "../settings/settings.repo.js";

/** Units added by a purchase: boxes × units per box. */
export function purchaseUnits(boxes: number, unitsPerBox: number) {
  return boxes * unitsPerBox;
}

/** Cost of one selling unit from a box cost, rounded to the nearest paisa (half up). */
export function unitCostPaise(costPerBoxPaise: number, unitsPerBox: number) {
  return roundDiv(costPerBoxPaise, unitsPerBox);
}

export type StockStatus = "ok" | "low" | "out" | "untracked";
export function stockStatus(
  p: { trackStock: boolean; lowStockLevel: number },
  quantity: number,
): StockStatus {
  if (!p.trackStock) return "untracked";
  if (quantity <= 0) return "out";
  if (quantity <= p.lowStockLevel) return "low";
  return "ok";
}

export async function stockOf(db: Executor, productIds: string[]): Promise<Map<string, number>> {
  if (!productIds.length) return new Map();
  const rows = await db
    .select()
    .from(productStock)
    .where(inArray(productStock.productId, productIds));
  return new Map(rows.map((r) => [r.productId, Number(r.quantity)]));
}

interface Movement {
  productId: string;
  quantityDelta: number;
  reason: StockReason;
  refType: StockRefType | null;
  refId: string | null;
  note?: string | null;
  createdBy: string | null;
}

export async function insertMovements(db: Executor, rows: Movement[]) {
  const nonZero = rows.filter((r) => r.quantityDelta !== 0);
  if (nonZero.length) await db.insert(stockMovements).values(nonZero);
}

export interface SaleLine {
  productId: string;
  quantity: number;
  refType: StockRefType;
  refId: string;
}

/**
 * Records a sale (stock goes down) for each tracked product. Runs inside the caller's
 * transaction. When the club blocks negative stock, the product rows are locked (in id
 * order) and a sale beyond the shelf count is refused with 422.
 *
 * The lock is FOR NO KEY UPDATE, not FOR UPDATE: inserting a session or tab item has already
 * taken a KEY SHARE lock on the product (foreign-key check), and FOR UPDATE would conflict
 * with another sale's KEY SHARE and deadlock. NO KEY UPDATE still serialises sellers.
 */
export async function deductStock(
  db: Executor,
  lines: SaleLine[],
  actorId: string | null,
  opts: { skipNegativeCheck?: boolean } = {},
) {
  if (!lines.length) return;
  const ids = [...new Set(lines.map((l) => l.productId))].sort();
  const { allowNegativeStock } = await settingsRepo.get(db);
  const check = !allowNegativeStock && !opts.skipNegativeCheck;

  const q = db
    .select({
      id: products.id,
      name: products.name,
      trackStock: products.trackStock,
      unitLabel: products.unitLabel,
    })
    .from(products)
    .where(inArray(products.id, ids))
    .orderBy(asc(products.id));
  const rows = check ? await q.for("no key update") : await q;
  const tracked = new Map(rows.filter((r) => r.trackStock).map((r) => [r.id, r]));
  const sale = lines.filter((l) => tracked.has(l.productId));
  if (!sale.length) return;

  if (check) {
    const current = await stockOf(db, [...tracked.keys()]);
    const wanted = new Map<string, number>();
    for (const l of sale) wanted.set(l.productId, (wanted.get(l.productId) ?? 0) + l.quantity);
    for (const [productId, qty] of wanted) {
      const available = current.get(productId) ?? 0;
      if (available - qty < 0) {
        const p = tracked.get(productId)!;
        throw unprocessable(
          "INSUFFICIENT_STOCK",
          `Only ${Math.max(0, available)} ${p.name} left in stock`,
          {
            productId,
            productName: p.name,
            availableQuantity: available,
          },
        );
      }
    }
  }

  await insertMovements(
    db,
    sale.map((l) => ({
      productId: l.productId,
      quantityDelta: -l.quantity,
      reason: "sale",
      refType: l.refType,
      refId: l.refId,
      createdBy: actorId,
    })),
  );
}

/** Net stock change recorded against one reference, per product. */
async function netForRef(db: Executor, refType: StockRefType, refId: string) {
  return db
    .select({
      productId: stockMovements.productId,
      net: sql<number>`sum(${stockMovements.quantityDelta})::int`,
    })
    .from(stockMovements)
    .where(and(eq(stockMovements.refType, refType), eq(stockMovements.refId, refId)))
    .groupBy(stockMovements.productId);
}

/**
 * Puts back whatever a sale reference took. Only undoes movements that exist, so items sold
 * before stock tracking started (no movement) never inflate stock when removed.
 */
export async function reverseStock(
  db: Executor,
  refType: StockRefType,
  refId: string,
  actorId: string | null,
  note?: string,
) {
  const nets = await netForRef(db, refType, refId);
  await insertMovements(
    db,
    nets
      .filter((n) => Number(n.net) < 0)
      .map((n) => ({
        productId: n.productId,
        quantityDelta: -Number(n.net),
        reason: "sale_reversal",
        refType,
        refId,
        note: note ?? null,
        createdBy: actorId,
      })),
  );
}

/** Re-points a sale from one reference to another (tab item → table item). Stock is unchanged. */
export async function moveStockRef(
  db: Executor,
  from: { refType: StockRefType; refId: string },
  to: { refType: StockRefType; refId: string },
  actorId: string | null,
) {
  const nets = (await netForRef(db, from.refType, from.refId)).filter((n) => Number(n.net) < 0);
  await insertMovements(db, [
    ...nets.map((n) => ({
      productId: n.productId,
      quantityDelta: -Number(n.net),
      reason: "sale_reversal" as const,
      refType: from.refType,
      refId: from.refId,
      note: "moved to table",
      createdBy: actorId,
    })),
    ...nets.map((n) => ({
      productId: n.productId,
      quantityDelta: Number(n.net),
      reason: "sale" as const,
      refType: to.refType,
      refId: to.refId,
      note: "moved from counter tab",
      createdBy: actorId,
    })),
  ]);
}
