import { Router } from "express";
import { z } from "zod";
import { idempotencyFrom } from "../../lib/idempotency.js";
import { idParam, reason } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, type Guards } from "../../middleware/guards.js";
import { adjustmentSchema, paymentsSchema } from "../sessions/sessions.routes.js";
import type { BillingService } from "./billing.service.js";

const counterBody = z
  .object({
    items: z
      .array(z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(99) }))
      .min(1, "Add at least one item")
      .max(50),
    payments: paymentsSchema,
    customerId: z.uuid().nullish(),
    customerName: z.string().trim().max(80).nullish(),
    adjustment: adjustmentSchema.nullish(),
  })
  .refine((v) => !(v.customerId && v.customerName), "Choose a customer or type a name, not both");
const listQuery = z.object({
  date: z.iso.date().optional(),
  kind: z.enum(["session", "counter"]).optional(),
  customerId: z.uuid().optional(),
});

export function billsRoutes(d: { guards: Guards; billing: BillingService }) {
  const r = Router();
  const any = () => d.guards.requireRole("admin", "worker");

  r.post("/counter-sales", any(), async (req, res) => {
    const user = currentUser(req);
    const b = parse(counterBody, req.body);
    const idem = idempotencyFrom(req, user.id, "counter-sale");
    const out = await d.billing.counterSale(b, idem, actorOf(req), user.role);
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json(out.body);
  });

  r.get("/bills", any(), async (req, res) => {
    const q = parse(listQuery, req.query);
    res.json(
      await d.billing.listBills(
        { businessDate: q.date, kind: q.kind, customerId: q.customerId },
        currentUser(req).role,
      ),
    );
  });

  r.get("/bills/:id", any(), async (req, res) => {
    res.json(await d.billing.getBill(idParam(req.params.id, "Bill"), currentUser(req).role));
  });

  r.post("/bills/:id/reopen", d.guards.requireRole("admin"), async (req, res) => {
    const b = parse(z.object({ reason }), req.body);
    res.json(
      await d.billing.reopen(
        idParam(req.params.id, "Bill"),
        b.reason,
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  return r;
}
