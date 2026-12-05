import { businessDate, computeBill, ruleAppliesAt, type BillResult } from "@snooker/billing-engine";
import { asc, eq } from "drizzle-orm";
import type { Db, Executor } from "../../db/client.js";
import { discounts, type Discount } from "../../db/schema.js";
import { notFound, unprocessable } from "../../lib/errors.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { catalogRepo } from "../catalog/catalog.repo.js";
import { runEngine } from "../billing/billing.service.js";
import { activeDiscountRules, toEngineRule } from "./discounts.rules.js";
import { settingsRepo } from "../settings/settings.repo.js";

export type DiscountStatus = "active" | "scheduled" | "expired" | "off";

export function discountStatus(
  d: Pick<Discount, "isActive" | "validFrom" | "validTo">,
  today: string,
): DiscountStatus {
  if (!d.isActive) return "off";
  if (d.validTo && d.validTo < today) return "expired";
  if (d.validFrom && d.validFrom > today) return "scheduled";
  return "active";
}

export interface DiscountInput {
  name: string;
  type: Discount["type"];
  percentBasisPoints?: number | null;
  flatAmountPaise?: number | null;
  overrideRatePerHourPaise?: number | null;
  scope: Discount["scope"];
  tableTypeId?: string | null;
  tableId?: string | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  validFrom?: string | null;
  validTo?: string | null;
  isActive?: boolean;
}

/** Keeps only the value field that belongs to the type, and only the id that belongs to the scope. */
function normalise(v: DiscountInput) {
  return {
    // Discount names are always stored and shown in capitals.
    name: v.name.trim().toUpperCase(),
    type: v.type,
    percentBasisPoints: v.type === "percent" ? (v.percentBasisPoints ?? null) : null,
    flatAmountPaise: v.type === "flat" ? (v.flatAmountPaise ?? null) : null,
    overrideRatePerHourPaise:
      v.type === "rate_override" ? (v.overrideRatePerHourPaise ?? null) : null,
    scope: v.scope,
    tableTypeId: v.scope === "table_type" ? (v.tableTypeId ?? null) : null,
    tableId: v.scope === "table" ? (v.tableId ?? null) : null,
    daysOfWeek: [...new Set(v.daysOfWeek)].sort(),
    startTime: v.startTime,
    endTime: v.endTime,
    validFrom: v.validFrom ?? null,
    validTo: v.validTo ?? null,
    isActive: v.isActive ?? true,
  };
}

export function createDiscountsService(deps: { db: Db; now: () => Date }) {
  const { db, now } = deps;

  async function today(ex: Executor = db) {
    const s = await settingsRepo.get(ex);
    return businessDate(now(), s.timezone, s.businessDayCutoffHour);
  }

  async function view(d: Discount, todayDate: string) {
    return {
      ...toEngineRule(d),
      status: discountStatus(d, todayDate),
      updatedAt: d.updatedAt.toISOString(),
    };
  }

  /** Validates what Zod cannot: referenced table/type exist; warns about a non-saving override. */
  async function check(ex: Executor, v: ReturnType<typeof normalise>) {
    const warnings: string[] = [];
    if (v.type === "percent" && v.percentBasisPoints === null)
      throw unprocessable("VALUE_REQUIRED", "Enter the percentage");
    if (v.type === "flat" && v.flatAmountPaise === null)
      throw unprocessable("VALUE_REQUIRED", "Enter the amount off");
    if (v.type === "rate_override" && v.overrideRatePerHourPaise === null)
      throw unprocessable("VALUE_REQUIRED", "Enter the offer rate per hour");
    if (
      v.scope === "table_type" &&
      !(v.tableTypeId && (await catalogRepo.findTableType(ex, v.tableTypeId)))
    ) {
      throw unprocessable("UNKNOWN_TABLE_TYPE", "Choose a table type");
    }
    if (v.scope === "table" && !(v.tableId && (await catalogRepo.findTable(ex, v.tableId)))) {
      throw unprocessable("UNKNOWN_TABLE", "Choose a table");
    }
    if (v.type === "rate_override" && v.overrideRatePerHourPaise !== null) {
      // Which current rates does this rule touch?
      const typeIds =
        v.scope === "table_type"
          ? [v.tableTypeId!]
          : v.scope === "table"
            ? [(await catalogRepo.findTable(ex, v.tableId!))!.tableTypeId]
            : (await catalogRepo.listTableTypes(ex)).map((t) => t.id);
      for (const id of typeIds) {
        const t = await catalogRepo.findTableType(ex, id);
        const rate = await catalogRepo.rateAt(ex, id, now());
        if (t && rate !== undefined && v.overrideRatePerHourPaise >= rate) {
          warnings.push(
            `The offer rate is not lower than ${t.name}'s current rate, so ${t.name} tables get no discount`,
          );
        }
      }
    }
    return warnings;
  }

  return {
    async list() {
      const rows = await db.select().from(discounts).orderBy(asc(discounts.createdAt));
      const t = await today();
      return Promise.all(rows.map((d) => view(d, t)));
    },

    async create(v: DiscountInput, actor: Actor) {
      const data = normalise(v);
      return db.transaction(async (tx) => {
        const warnings = await check(tx, data);
        const [d] = await tx
          .insert(discounts)
          .values({ ...data, createdBy: actor.userId })
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "discount",
          entityId: d!.id,
          action: "discount.create",
          after: toEngineRule(d!),
        });
        return { discount: await view(d!, await today(tx)), warnings };
      });
    },

    async update(id: string, v: Partial<DiscountInput>, actor: Actor) {
      return db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(discounts)
          .where(eq(discounts.id, id))
          .limit(1)
          .for("update");
        if (!before) throw notFound("Discount");
        const merged = normalise({ ...toEngineRule(before), ...v } as DiscountInput);
        const warnings = await check(tx, merged);
        const [after] = await tx
          .update(discounts)
          .set({ ...merged, updatedAt: new Date() })
          .where(eq(discounts.id, id))
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "discount",
          entityId: id,
          action: "discount.update",
          before: toEngineRule(before),
          after: toEngineRule(after!),
        });
        return { discount: await view(after!, await today(tx)), warnings };
      });
    },

    async toggle(id: string, actor: Actor) {
      return db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(discounts)
          .where(eq(discounts.id, id))
          .limit(1)
          .for("update");
        if (!before) throw notFound("Discount");
        const [after] = await tx
          .update(discounts)
          .set({ isActive: !before.isActive, updatedAt: new Date() })
          .where(eq(discounts.id, id))
          .returning();
        await writeAudit(tx, {
          ...actor,
          entityType: "discount",
          entityId: id,
          action: after!.isActive ? "discount.activate" : "discount.deactivate",
          before: { isActive: before.isActive },
          after: { isActive: after!.isActive },
        });
        return { discount: await view(after!, await today(tx)) };
      });
    },

    /**
     * Bills a made-up session on one table, with and without the discounts, using today's
     * rates and rounding. `includeRuleIds` lets admin try a rule that is switched off.
     */
    async simulate(v: {
      tableId: string;
      startedAt: Date;
      endedAt: Date;
      pauses: { from: Date; to: Date }[];
      includeRuleIds?: string[];
    }) {
      if (v.endedAt <= v.startedAt)
        throw unprocessable("BAD_RANGE", "The end must be after the start");
      if (v.endedAt.getTime() - v.startedAt.getTime() > 24 * 3_600_000)
        throw unprocessable("BAD_RANGE", "Simulate at most 24 hours");
      const table = await catalogRepo.findTable(db, v.tableId);
      if (!table) throw unprocessable("UNKNOWN_TABLE", "Choose a table");
      const type = (await catalogRepo.findTableType(db, table.tableTypeId))!;
      const rate =
        (await catalogRepo.rateAt(db, type.id, v.startedAt)) ??
        (await catalogRepo.rateAt(db, type.id, now()));
      if (rate === undefined) throw unprocessable("NO_RATE", "This table type has no rate yet");

      const pauses = [...v.pauses].sort((a, b) => a.from.getTime() - b.from.getTime());
      const segments = [];
      let cursor = v.startedAt;
      for (const p of pauses) {
        if (p.from < cursor || p.to <= p.from || p.to > v.endedAt)
          throw unprocessable(
            "BAD_PAUSE",
            "Pauses must be inside the session, in order, and not overlap",
          );
        segments.push({ start: cursor, end: p.from });
        cursor = p.to;
      }
      segments.push({ start: cursor, end: v.endedAt });

      const settings = await settingsRepo.get(db);
      const rules = await activeDiscountRules(db);
      if (v.includeRuleIds?.length) {
        const extra = await db.select().from(discounts);
        for (const d of extra.filter((x) => v.includeRuleIds!.includes(x.id) && !x.isActive))
          rules.push({ ...toEngineRule(d), isActive: true });
      }
      const input = {
        now: v.endedAt,
        rounding: {
          stepMinutes: type.roundingStepMinutes,
          mode: type.roundingMode,
          minChargeMinutes: type.minChargeMinutes,
        },
        items: [],
        timeZone: settings.timezone,
        segments: segments.map((s) => ({
          tableId: table.id,
          tableName: table.name,
          tableTypeId: type.id,
          tableTypeName: type.name,
          ratePerHourPaise: rate,
          startedAt: s.start,
          endedAt: s.end,
        })),
      };
      const without: BillResult = runEngine(() => computeBill({ ...input, discounts: [] }));
      const withDiscount: BillResult = runEngine(() => computeBill({ ...input, discounts: rules }));
      return { timeZone: settings.timezone, without, with: withDiscount };
    },

    /** Offers running right now, by table. Names only: safe for workers. */
    async activeNow() {
      const settings = await settingsRepo.get(db);
      const rules = await activeDiscountRules(db);
      const tables = await catalogRepo.listTables(db, false);
      const at = now();
      return rules
        .map((r) => ({
          id: r.id,
          name: r.name,
          tableIds: tables
            .filter(({ table }) =>
              ruleAppliesAt(r, at, settings.timezone, {
                tableId: table.id,
                tableTypeId: table.tableTypeId,
              }),
            )
            .map(({ table }) => table.id),
        }))
        .filter((r) => r.tableIds.length);
    },
  };
}

export type DiscountsService = ReturnType<typeof createDiscountsService>;
