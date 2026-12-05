import type { Role } from "../../db/schema.js";
import type { Product } from "../../db/schema.js";

/** Cost price is only ever returned to admins. */
export function publicProduct(p: Product, role: Role) {
  return {
    id: p.id,
    name: p.name,
    category: p.category,
    unitLabel: p.unitLabel,
    sellingPricePaise: p.sellingPricePaise,
    ...(role === "admin" ? { costPricePaise: p.costPricePaise } : {}),
    isActive: p.isActive,
    sortOrder: p.sortOrder,
  };
}
