import { Router } from "express";
import { z } from "zod";
import { SETTLEMENT_METHODS } from "../../db/schema.js";
import { idempotencyFrom } from "../../lib/idempotency.js";
import { idParam, positivePaise, reason } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, type Guards } from "../../middleware/guards.js";
import type { MembershipService } from "./membership.service.js";

const planFields = {
  name: z.string().trim().min(1, "Name is required").max(60),
  pricePaise: positivePaise,
  minutes: z.number().int().min(1, "Minutes must be at least 1").max(100_000),
  tableTypeId: z.uuid().nullable(),
  validityDays: z.number().int().min(1).max(3650).nullable(),
  isActive: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
};
const createPlan = z.object(planFields);
const patchPlan = z
  .object(planFields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
const rechargeBody = z.object({
  planId: z.uuid(),
  method: z.enum(SETTLEMENT_METHODS),
  reference: z.string().trim().max(60).nullish(),
});
const adjustBody = z.object({
  deltaMinutes: z
    .number()
    .int()
    .min(-100_000)
    .max(100_000)
    .refine((n) => n !== 0, "Minutes cannot be zero"),
  tableTypeId: z.uuid().nullable().default(null),
  validityDays: z.number().int().min(1).max(3650).nullable().default(null),
  reason,
});

export function membershipRoutes(d: { guards: Guards; membership: MembershipService }) {
  const r = Router();
  const any = () => d.guards.requireRole("admin", "worker");
  const admin = () => d.guards.requireRole("admin");
  const cid = (raw: unknown) => idParam(raw, "Customer");

  r.get("/membership-plans", any(), async (req, res) => {
    res.json({ items: await d.membership.listPlans(currentUser(req).role) });
  });
  r.post("/membership-plans", admin(), async (req, res) => {
    res
      .status(201)
      .json({ plan: await d.membership.createPlan(parse(createPlan, req.body), actorOf(req)) });
  });
  r.patch("/membership-plans/:id", admin(), async (req, res) => {
    res.json({
      plan: await d.membership.updatePlan(
        idParam(req.params.id, "Plan"),
        parse(patchPlan, req.body),
        actorOf(req),
      ),
    });
  });

  r.post("/customers/:id/recharge", any(), async (req, res) => {
    const user = currentUser(req);
    const out = await d.membership.recharge(
      cid(req.params.id),
      parse(rechargeBody, req.body),
      idempotencyFrom(req, user.id, "membership.recharge"),
      actorOf(req),
      user.role,
    );
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json(out.body);
  });

  r.get("/customers/:id/membership", any(), async (req, res) => {
    res.json(await d.membership.membership(cid(req.params.id)));
  });

  r.post("/customers/:id/membership/adjustments", admin(), async (req, res) => {
    res
      .status(201)
      .json(
        await d.membership.adjust(cid(req.params.id), parse(adjustBody, req.body), actorOf(req)),
      );
  });

  r.get("/memberships/summary", admin(), async (_req, res) => {
    res.json(await d.membership.summary());
  });

  r.post("/memberships/expire", admin(), async (_req, res) => {
    res.json(await d.membership.expireNow());
  });

  return r;
}
