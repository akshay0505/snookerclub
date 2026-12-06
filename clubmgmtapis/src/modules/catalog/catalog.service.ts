import type { Db } from "../../db/client.js";
import type { ProductCategory, Role, RoundingMode } from "../../db/schema.js";
import { isUniqueViolation } from "../../lib/db-errors.js";
import { conflict, notFound, unprocessable } from "../../lib/errors.js";
import { writeAudit, type Actor } from "../audit/audit.js";
import { catalogRepo } from "./catalog.repo.js";
import { stockOf } from "../stock/ledger.js";
import { publicProduct } from "./catalog.serialize.js";

const iso = (d: Date) => d.toISOString();

export function createCatalogService(deps: { db: Db; now?: () => Date }) {
  const { db } = deps;
  const now = deps.now ?? (() => new Date());

  async function tableTypeView(t: Awaited<ReturnType<typeof catalogRepo.listTableTypes>>[number]) {
    const at = now();
    const [currentRatePaise, next, history] = await Promise.all([
      catalogRepo.rateAt(db, t.id, at),
      catalogRepo.nextRate(db, t.id, at),
      catalogRepo.rateHistory(db, t.id),
    ]);
    return {
      id: t.id,
      name: t.name,
      roundingStepMinutes: t.roundingStepMinutes,
      roundingMode: t.roundingMode,
      minChargeMinutes: t.minChargeMinutes,
      isActive: t.isActive,
      currentRatePaise: currentRatePaise ?? null,
      nextRate: next
        ? { ratePerHourPaise: next.ratePerHourPaise, effectiveFrom: iso(next.effectiveFrom) }
        : null,
      rateHistory: history.map((r) => ({
        id: r.id,
        ratePerHourPaise: r.ratePerHourPaise,
        effectiveFrom: iso(r.effectiveFrom),
        createdAt: iso(r.createdAt),
      })),
    };
  }

  const tableTypeAudit = (t: {
    roundingStepMinutes: number;
    roundingMode: string;
    minChargeMinutes: number;
  }) => ({
    roundingStepMinutes: t.roundingStepMinutes,
    roundingMode: t.roundingMode,
    minChargeMinutes: t.minChargeMinutes,
  });

  return {
    async listTableTypes() {
      const types = await catalogRepo.listTableTypes(db);
      return Promise.all(types.map(tableTypeView));
    },

    async updateTableTypeSettings(
      id: string,
      v: { roundingStepMinutes: number; roundingMode: RoundingMode; minChargeMinutes: number },
      actor: Actor,
    ) {
      const updated = await db.transaction(async (tx) => {
        const before = await catalogRepo.findTableType(tx, id, true);
        if (!before) throw notFound("Table type");
        const after = await catalogRepo.updateTableType(tx, id, v);
        await writeAudit(tx, {
          ...actorFields(actor),
          entityType: "table_type",
          entityId: id,
          action: "table_type.settings_update",
          before: { name: before.name, ...tableTypeAudit(before) },
          after: { name: after.name, ...tableTypeAudit(after) },
        });
        return after;
      });
      return tableTypeView(updated);
    },

    async addRate(id: string, v: { ratePerHourPaise: number; effectiveFrom?: Date }, actor: Actor) {
      const at = now();
      const effectiveFrom = v.effectiveFrom ?? at;
      if (effectiveFrom.getTime() < at.getTime() - 60_000) {
        throw unprocessable("RATE_IN_PAST", "A new rate cannot start in the past");
      }
      const type = await db.transaction(async (tx) => {
        const t = await catalogRepo.findTableType(tx, id, true);
        if (!t) throw notFound("Table type");
        const previous = await catalogRepo.rateAt(tx, id, effectiveFrom);
        const rate = await catalogRepo.insertRate(tx, {
          tableTypeId: id,
          ratePerHourPaise: v.ratePerHourPaise,
          effectiveFrom,
          createdBy: actor.userId,
        });
        await writeAudit(tx, {
          ...actorFields(actor),
          entityType: "table_type",
          entityId: id,
          action: "table_type.rate_add",
          before: { name: t.name, ratePerHourPaise: previous ?? null },
          after: {
            name: t.name,
            ratePerHourPaise: rate.ratePerHourPaise,
            effectiveFrom: iso(rate.effectiveFrom),
          },
        });
        return t;
      });
      return tableTypeView(type);
    },

    async listTables(includeInactive: boolean) {
      const rows = await catalogRepo.listTables(db, includeInactive);
      return rows.map(({ table: t, typeName }) => ({
        id: t.id,
        name: t.name,
        tableTypeId: t.tableTypeId,
        tableTypeName: typeName,
        isActive: t.isActive,
        sortOrder: t.sortOrder,
      }));
    },

    async createTable(v: { name: string; tableTypeId: string; sortOrder?: number }, actor: Actor) {
      try {
        return await db.transaction(async (tx) => {
          if (!(await catalogRepo.findTableType(tx, v.tableTypeId)))
            throw unprocessable("UNKNOWN_TABLE_TYPE", "Unknown table type");
          const sortOrder = v.sortOrder ?? (await catalogRepo.maxSortOrder(tx, "tables")) + 1;
          const t = await catalogRepo.insertTable(tx, {
            name: v.name,
            tableTypeId: v.tableTypeId,
            sortOrder,
            createdBy: actor.userId,
          });
          await writeAudit(tx, {
            ...actorFields(actor),
            entityType: "table",
            entityId: t.id,
            action: "table.create",
            after: t,
          });
          return t;
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("NAME_TAKEN", "A table with this name already exists");
        throw e;
      }
    },

    async updateTable(
      id: string,
      v: { name?: string; tableTypeId?: string; isActive?: boolean; sortOrder?: number },
      actor: Actor,
    ) {
      try {
        return await db.transaction(async (tx) => {
          const before = await catalogRepo.findTable(tx, id, true);
          if (!before) throw notFound("Table");
          if (v.tableTypeId && !(await catalogRepo.findTableType(tx, v.tableTypeId))) {
            throw unprocessable("UNKNOWN_TABLE_TYPE", "Unknown table type");
          }
          if (
            v.isActive === false &&
            before.isActive &&
            (await catalogRepo.tableHasLiveSession(tx, id))
          ) {
            throw unprocessable("TABLE_IN_USE", "Close the running session on this table first");
          }
          const after = await catalogRepo.updateTable(tx, id, v);
          await writeAudit(tx, {
            ...actorFields(actor),
            entityType: "table",
            entityId: id,
            action: "table.update",
            before,
            after,
          });
          return after;
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("NAME_TAKEN", "A table with this name already exists");
        throw e;
      }
    },

    async listProducts(role: Role, includeInactive: boolean) {
      const rows = await catalogRepo.listProducts(db, role === "admin" && includeInactive);
      const stock = await stockOf(
        db,
        rows.map((p) => p.id),
      );
      return rows.map((p) => publicProduct(p, role, stock.get(p.id) ?? 0));
    },

    async createProduct(
      v: {
        name: string;
        category: ProductCategory;
        unitLabel?: string;
        sellingPricePaise: number;
        costPricePaise?: number | null;
        sortOrder?: number;
        unitsPerBox?: number;
        lowStockLevel?: number;
        trackStock?: boolean;
      },
      actor: Actor,
    ) {
      try {
        return await db.transaction(async (tx) => {
          const sortOrder = v.sortOrder ?? (await catalogRepo.maxSortOrder(tx, "products")) + 1;
          const p = await catalogRepo.insertProduct(tx, {
            ...v,
            sortOrder,
            createdBy: actor.userId,
          });
          await writeAudit(tx, {
            ...actorFields(actor),
            entityType: "product",
            entityId: p.id,
            action: "product.create",
            after: publicProduct(p, "admin"),
          });
          return publicProduct(p, "admin");
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("NAME_TAKEN", "A product with this name already exists");
        throw e;
      }
    },

    async updateProduct(
      id: string,
      v: Partial<{
        name: string;
        category: ProductCategory;
        unitLabel: string;
        sellingPricePaise: number;
        costPricePaise: number | null;
        isActive: boolean;
        sortOrder: number;
        unitsPerBox: number;
        lowStockLevel: number;
        trackStock: boolean;
      }>,
      actor: Actor,
    ) {
      try {
        return await db.transaction(async (tx) => {
          const before = await catalogRepo.findProduct(tx, id, true);
          if (!before) throw notFound("Product");
          const after = await catalogRepo.updateProduct(tx, id, v);
          const quantity = (await stockOf(tx, [id])).get(id) ?? 0;
          await writeAudit(tx, {
            ...actorFields(actor),
            entityType: "product",
            entityId: id,
            action: "product.update",
            before: publicProduct(before, "admin", quantity),
            after: publicProduct(after, "admin", quantity),
          });
          return publicProduct(after, "admin", quantity);
        });
      } catch (e) {
        if (isUniqueViolation(e))
          throw conflict("NAME_TAKEN", "A product with this name already exists");
        throw e;
      }
    },
  };
}

function actorFields(actor: Actor) {
  return { userId: actor.userId, requestId: actor.requestId };
}

export type CatalogService = ReturnType<typeof createCatalogService>;
