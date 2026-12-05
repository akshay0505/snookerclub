import type { DiscountRule } from "@snooker/billing-engine";
import { asc, eq } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { discounts, type Discount } from "../../db/schema.js";

/** The engine's view of a stored rule. */
export function toEngineRule(d: Discount): DiscountRule {
  return {
    id: d.id,
    name: d.name,
    type: d.type,
    percentBasisPoints: d.percentBasisPoints,
    flatAmountPaise: d.flatAmountPaise,
    overrideRatePerHourPaise: d.overrideRatePerHourPaise,
    scope: d.scope,
    tableTypeId: d.tableTypeId,
    tableId: d.tableId,
    daysOfWeek: [...d.daysOfWeek].sort(),
    startTime: d.startTime,
    endTime: d.endTime,
    validFrom: d.validFrom,
    validTo: d.validTo,
    isActive: d.isActive,
    createdAt: d.createdAt.toISOString(),
  };
}

/** Active rules, oldest first, for billing and the board. */
export async function activeDiscountRules(db: Executor): Promise<DiscountRule[]> {
  const rows = await db
    .select()
    .from(discounts)
    .where(eq(discounts.isActive, true))
    .orderBy(asc(discounts.createdAt));
  return rows.map(toEngineRule);
}
