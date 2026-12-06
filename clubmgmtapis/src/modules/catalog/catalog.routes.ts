import { Router } from "express";
import { z } from "zod";
import { PRODUCT_CATEGORIES, ROUNDING_MODES } from "../../db/schema.js";
import { idParam, paise, positivePaise } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, type Guards } from "../../middleware/guards.js";
import type { CatalogService } from "./catalog.service.js";

const nonEmpty = (o: object) => Object.keys(o).length > 0;

const settingsBody = z.object({
  roundingStepMinutes: z.union([
    z.literal(1),
    z.literal(5),
    z.literal(10),
    z.literal(15),
    z.literal(30),
  ]),
  roundingMode: z.enum(ROUNDING_MODES),
  minChargeMinutes: z.number().int().min(0).max(600),
});
const rateBody = z.object({
  ratePerHourPaise: positivePaise,
  effectiveFrom: z.iso.datetime({ offset: true }).optional(),
});
const tableName = z.string().trim().min(1).max(40);
const createTableBody = z.object({
  name: tableName,
  tableTypeId: z.uuid(),
  sortOrder: z.number().int().min(0).max(1000).optional(),
});
const patchTableBody = z
  .object({
    name: tableName.optional(),
    tableTypeId: z.uuid().optional(),
    isActive: z.boolean().optional(),
    sortOrder: z.number().int().min(0).max(1000).optional(),
  })
  .strict()
  .refine(nonEmpty, "Nothing to update");
const productFields = {
  name: z.string().trim().min(1).max(60),
  category: z.enum(PRODUCT_CATEGORIES),
  unitLabel: z.string().trim().min(1).max(20),
  sellingPricePaise: paise,
  costPricePaise: paise.nullable(),
  sortOrder: z.number().int().min(0).max(10_000),
  unitsPerBox: z.number().int().min(1).max(10_000),
  lowStockLevel: z.number().int().min(0).max(1_000_000),
  trackStock: z.boolean(),
};
const createProductBody = z.object({
  ...productFields,
  unitLabel: productFields.unitLabel.optional(),
  costPricePaise: productFields.costPricePaise.optional(),
  sortOrder: productFields.sortOrder.optional(),
  unitsPerBox: productFields.unitsPerBox.optional(),
  lowStockLevel: productFields.lowStockLevel.optional(),
  trackStock: productFields.trackStock.optional(),
});
const patchProductBody = z
  .object({
    name: productFields.name.optional(),
    category: productFields.category.optional(),
    unitLabel: productFields.unitLabel.optional(),
    sellingPricePaise: productFields.sellingPricePaise.optional(),
    costPricePaise: productFields.costPricePaise.optional(),
    sortOrder: productFields.sortOrder.optional(),
    unitsPerBox: productFields.unitsPerBox.optional(),
    lowStockLevel: productFields.lowStockLevel.optional(),
    trackStock: productFields.trackStock.optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(nonEmpty, "Nothing to update");
const listQuery = z.object({ all: z.enum(["0", "1", "true", "false"]).optional() });
const wantsAll = (q: unknown) => ["1", "true"].includes(parse(listQuery, q).all ?? "");

export function catalogRoutes(d: { guards: Guards; catalog: CatalogService }) {
  const r = Router();
  const { guards, catalog } = d;

  r.get("/table-types", guards.requireRole("admin", "worker"), async (_req, res) => {
    res.json({ items: await catalog.listTableTypes() });
  });

  r.put("/table-types/:id/settings", guards.requireRole("admin"), async (req, res) => {
    const body = parse(settingsBody, req.body);
    res.json({
      tableType: await catalog.updateTableTypeSettings(
        idParam(req.params.id, "Table type"),
        body,
        actorOf(req),
      ),
    });
  });

  r.post("/table-types/:id/rates", guards.requireRole("admin"), async (req, res) => {
    const body = parse(rateBody, req.body);
    const tableType = await catalog.addRate(
      idParam(req.params.id, "Table type"),
      {
        ratePerHourPaise: body.ratePerHourPaise,
        effectiveFrom: body.effectiveFrom ? new Date(body.effectiveFrom) : undefined,
      },
      actorOf(req),
    );
    res.status(201).json({ tableType });
  });

  r.get("/tables", guards.requireRole("admin", "worker"), async (req, res) => {
    const all = currentUser(req).role === "admin" && wantsAll(req.query);
    res.json({ items: await catalog.listTables(all) });
  });

  r.post("/tables", guards.requireRole("admin"), async (req, res) => {
    res
      .status(201)
      .json({ table: await catalog.createTable(parse(createTableBody, req.body), actorOf(req)) });
  });

  r.patch("/tables/:id", guards.requireRole("admin"), async (req, res) => {
    res.json({
      table: await catalog.updateTable(
        idParam(req.params.id, "Table"),
        parse(patchTableBody, req.body),
        actorOf(req),
      ),
    });
  });

  r.get("/products", guards.requireRole("admin", "worker"), async (req, res) => {
    res.json({ items: await catalog.listProducts(currentUser(req).role, wantsAll(req.query)) });
  });

  r.post("/products", guards.requireRole("admin"), async (req, res) => {
    res.status(201).json({
      product: await catalog.createProduct(parse(createProductBody, req.body), actorOf(req)),
    });
  });

  r.patch("/products/:id", guards.requireRole("admin"), async (req, res) => {
    res.json({
      product: await catalog.updateProduct(
        idParam(req.params.id, "Product"),
        parse(patchProductBody, req.body),
        actorOf(req),
      ),
    });
  });

  return r;
}
