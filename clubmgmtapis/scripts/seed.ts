/**
 * Seeds table types, rates, tables and products. Safe to run more than once: anything that
 * already exists (matched by name) is left alone.
 *
 *   pnpm seed                         (local)
 *   node dist/scripts/seed.js         (staging / production container)
 *
 * ⚠️  PLACEHOLDER DATA. Replace the values below with the club's real rates, rounding choice
 *     and price list before seeding staging (docs/phase-1 "Needs from you").
 */
import { sql } from "drizzle-orm";
import { createDb } from "../src/db/client.js";
import {
  products,
  snookerTables,
  tableTypeRates,
  tableTypes,
  type ProductCategory,
  type RoundingMode,
} from "../src/db/schema.js";
import { writeAudit } from "../src/modules/audit/audit.js";

const TABLE_TYPES: {
  name: string;
  ratePerHourRupees: number;
  step: number;
  mode: RoundingMode;
  minChargeMinutes: number;
}[] = [
  { name: "Royal", ratePerHourRupees: 300, step: 1, mode: "up", minChargeMinutes: 1 }, // PLACEHOLDER
  { name: "Medium", ratePerHourRupees: 210, step: 1, mode: "up", minChargeMinutes: 1 }, // PLACEHOLDER
];

const TABLES: { name: string; type: string }[] = [
  { name: "Table 1", type: "Medium" },
  { name: "Table 2", type: "Royal" },
  { name: "Table 3", type: "Royal" },
  { name: "Table 4", type: "Medium" },
];

// name, category, unit, selling ₹, cost ₹ — PLACEHOLDER price list
const PRODUCTS: [string, ProductCategory, string, number, number | null][] = [];

const url = process.env.DB_URL;
if (!url) {
  console.error("DB_URL is required");
  process.exit(1);
}
const { db, pool } = createDb(url, 1);
const rupees = (r: number) => Math.round(r * 100);
const created: string[] = [];

try {
  await db.transaction(async (tx) => {
    const typeIds = new Map<string, string>();
    for (const [i, t] of TABLE_TYPES.entries()) {
      const [existing] = await tx
        .select()
        .from(tableTypes)
        .where(sql`lower(${tableTypes.name}) = ${t.name.toLowerCase()}`);
      if (existing) {
        typeIds.set(t.name, existing.id);
        continue;
      }
      const [row] = await tx
        .insert(tableTypes)
        .values({
          name: t.name,
          roundingStepMinutes: t.step,
          roundingMode: t.mode,
          minChargeMinutes: t.minChargeMinutes,
          sortOrder: i + 1,
        })
        .returning();
      await tx.insert(tableTypeRates).values({
        tableTypeId: row!.id,
        ratePerHourPaise: rupees(t.ratePerHourRupees),
        effectiveFrom: new Date("2000-01-01T00:00:00Z"),
      });
      typeIds.set(t.name, row!.id);
      created.push(`table type ${t.name} (₹${t.ratePerHourRupees}/h)`);
    }

    for (const [i, t] of TABLES.entries()) {
      const [existing] = await tx
        .select()
        .from(snookerTables)
        .where(sql`lower(${snookerTables.name}) = ${t.name.toLowerCase()}`);
      if (existing) continue;
      await tx
        .insert(snookerTables)
        .values({ name: t.name, tableTypeId: typeIds.get(t.type)!, sortOrder: i + 1 });
      created.push(`table ${t.name}`);
    }

    for (const [i, [name, category, unitLabel, sell, cost]] of PRODUCTS.entries()) {
      const [existing] = await tx
        .select()
        .from(products)
        .where(sql`lower(${products.name}) = ${name.toLowerCase()}`);
      if (existing) continue;
      await tx.insert(products).values({
        name,
        category,
        unitLabel,
        sellingPricePaise: rupees(sell),
        costPricePaise: cost === null ? null : rupees(cost),
        sortOrder: i + 1,
      });
      created.push(`product ${name}`);
    }

    if (created.length) {
      await writeAudit(tx, {
        userId: null,
        entityType: "seed",
        entityId: null,
        action: "seed.run",
        after: { created },
        reason: "seed script",
      });
    }
  });
  console.log(
    created.length
      ? `Seeded:\n  ${created.join("\n  ")}`
      : "Nothing to seed; everything already exists",
  );
} finally {
  await pool.end();
}
