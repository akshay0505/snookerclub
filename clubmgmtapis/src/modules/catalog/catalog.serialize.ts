import type { Product, Role } from "../../db/schema.js";
import { stockStatus } from "../stock/ledger.js";

/**
 * Everyone sees the available count and a status (ok / low / out / untracked).
 * Cost price, box size and the low-stock level are admin only.
 */
export function publicProduct(p: Product, role: Role, quantity = 0) {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    unitLabel: p.unitLabel,
    sellingPricePaise: p.sellingPricePaise,
    isActive: p.isActive,
    sortOrder: p.sortOrder,
    trackStock: p.trackStock,
    availableQuantity: p.trackStock ? quantity : null,
    stockStatus: stockStatus(p, quantity),
    ...(role === "admin"
      ? {
          costPricePaise: p.costPricePaise,
          unitsPerBox: p.unitsPerBox,
          lowStockLevel: p.lowStockLevel,
        }
      : {}),
  };
}
