import { Router } from "express";
import { z } from "zod";
import { idempotencyFrom } from "../../lib/idempotency.js";
import { idParam } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, type Guards } from "../../middleware/guards.js";
import { adjustmentSchema, paymentsSchema } from "../sessions/sessions.routes.js";
import type { CounterTabsService } from "./counter-tabs.service.js";

const item = z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(99) });
const createBody = z
  .object({
    customerId: z.uuid().nullish(),
    customerName: z.string().trim().max(80).nullish(),
    items: z.array(item).max(50).optional(),
  })
  .refine((v) => !(v.customerId && v.customerName), "Choose a customer or type a name, not both");
const closeBody = z.object({
  version: z.number().int().positive(),
  /** Who pays, chosen at payment (needed for credit when the tab was opened with just a name). */
  customerId: z.uuid().nullish(),
  payments: paymentsSchema,
  adjustment: adjustmentSchema.nullish(),
});
const transferBody = z.object({
  sessionId: z.uuid(),
  version: z.number().int().positive().optional(),
});
const cancelBody = z.object({ reason: z.string().trim().max(300).nullish() });

export function counterTabsRoutes(d: { guards: Guards; tabs: CounterTabsService }) {
  const r = Router();
  const any = () => d.guards.requireRole("admin", "worker");
  const tid = (raw: unknown) => idParam(raw, "Tab");
  const role = (req: Parameters<typeof currentUser>[0]) => currentUser(req).role;

  r.get("/", any(), async (req, res) => {
    res.json(await d.tabs.listOpen(role(req)));
  });

  r.post("/", any(), async (req, res) => {
    res.status(201).json(await d.tabs.create(parse(createBody, req.body), actorOf(req), role(req)));
  });

  r.get("/:id", any(), async (req, res) => {
    res.json(await d.tabs.view(tid(req.params.id), role(req)));
  });

  r.post("/:id/items", any(), async (req, res) => {
    res
      .status(201)
      .json(
        await d.tabs.addItem(tid(req.params.id), parse(item, req.body), actorOf(req), role(req)),
      );
  });

  r.delete("/:id/items/:itemId", any(), async (req, res) => {
    res.json(
      await d.tabs.removeItem(
        tid(req.params.id),
        idParam(req.params.itemId, "Item"),
        actorOf(req),
        role(req),
      ),
    );
  });

  r.post("/:id/cancel", any(), async (req, res) => {
    res.json(
      await d.tabs.cancel(tid(req.params.id), parse(cancelBody, req.body), actorOf(req), role(req)),
    );
  });

  r.post("/:id/transfer", any(), async (req, res) => {
    res.json(
      await d.tabs.transfer(
        tid(req.params.id),
        parse(transferBody, req.body),
        actorOf(req),
        role(req),
      ),
    );
  });

  r.post("/:id/close", any(), async (req, res) => {
    const user = currentUser(req);
    const body = parse(closeBody, req.body);
    const out = await d.tabs.close(
      tid(req.params.id),
      body,
      idempotencyFrom(req, user.id, "counter-tab.close"),
      actorOf(req),
      user.role,
    );
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json(out.body);
  });

  return r;
}
