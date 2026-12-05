import { Router } from "express";
import { z } from "zod";
import { idempotencyFrom } from "../../lib/idempotency.js";
import { paise, reason } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, type Guards } from "../../middleware/guards.js";
import type { StockService } from "./stock.service.js";

const purchaseBody = z.object({
  productId: z.uuid(),
  boxes: z.number().int().min(1).max(10_000),
  costPerBoxPaise: paise,
  purchasedOn: z.iso.date().optional(),
  note: z.string().trim().max(300).nullish(),
});
const purchasesQuery = z.object({
  productId: z.uuid().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const openingBody = z.object({
  counts: z
    .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(0).max(1_000_000) }))
    .min(1)
    .max(500),
  force: z.boolean().optional(),
  reason: z.string().trim().max(300).nullish(),
});
const adjustBody = z.object({
  productId: z.uuid(),
  quantityDelta: z
    .number()
    .int()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, "Quantity cannot be zero"),
  reason,
});
const movementsQuery = z.object({
  productId: z.uuid(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.coerce.number().int().positive().optional(),
});

export function stockRoutes(d: { guards: Guards; stock: StockService }) {
  const r = Router();
  const admin = () => d.guards.requireRole("admin");

  r.get("/inventory", admin(), async (_req, res) => {
    res.json({ items: await d.stock.inventory() });
  });

  r.get("/inventory/low-stock", admin(), async (_req, res) => {
    res.json({ items: await d.stock.lowStock() });
  });

  r.post("/stock/purchases", admin(), async (req, res) => {
    const body = parse(purchaseBody, req.body);
    const out = await d.stock.purchase(
      body,
      idempotencyFrom(req, currentUser(req).id, "stock.purchase"),
      actorOf(req),
    );
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json(out.body);
  });

  r.get("/stock/purchases", admin(), async (req, res) => {
    res.json({ items: await d.stock.listPurchases(parse(purchasesQuery, req.query)) });
  });

  r.post("/stock/opening", admin(), async (req, res) => {
    res.json(await d.stock.opening(parse(openingBody, req.body), actorOf(req)));
  });

  r.post("/stock/adjustments", admin(), async (req, res) => {
    res.status(201).json(await d.stock.adjust(parse(adjustBody, req.body), actorOf(req)));
  });

  r.get("/stock/movements", admin(), async (req, res) => {
    const q = parse(movementsQuery, req.query);
    res.json(
      await d.stock.movements({ productId: q.productId, limit: q.limit, beforeId: q.cursor }),
    );
  });

  return r;
}
