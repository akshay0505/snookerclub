import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { SETTLEMENT_METHODS } from "../../db/schema.js";
import { idempotencyFrom } from "../../lib/idempotency.js";
import { idParam, paise, positivePaise, reason } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, type Guards } from "../../middleware/guards.js";
import type { CustomersService } from "./customers.service.js";

const bool = z.enum(["0", "1", "true", "false"]).transform((v) => v === "1" || v === "true");
const listQuery = z.object({
  q: z.string().max(80).default(""),
  hasDues: bool.optional(),
  includeInactive: bool.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const name = z.string().trim().min(1, "Name is required").max(80);
const createBody = z.object({
  name,
  phone: z.string().trim().max(20).nullish(),
  notes: z.string().trim().max(500).nullish(),
  ignoreDuplicates: z.boolean().optional(),
});
const patchBody = z
  .object({
    name: name.optional(),
    phone: z.string().trim().max(20).nullish(),
    notes: z.string().trim().max(500).nullish(),
    creditLimitPaise: paise.nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
const ledgerQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.coerce.number().int().positive().optional(),
});
const settleBody = z.object({
  amountPaise: positivePaise,
  method: z.enum(SETTLEMENT_METHODS),
  reference: z.string().trim().max(60).nullish(),
});
const adjustBody = z.object({
  deltaPaise: z
    .number()
    .int()
    .min(-100_000_000)
    .max(100_000_000)
    .refine((n) => n !== 0, "Amount cannot be zero"),
  reason,
});
const writeoffBody = z.object({ amountPaise: positivePaise, reason });
const importBody = z.object({
  csv: z.string().min(1).max(500_000),
  dryRun: z.boolean().default(true),
});

export function customersRoutes(d: { guards: Guards; customers: CustomersService }) {
  const r = Router();
  const any = () => d.guards.requireRole("admin", "worker");
  const admin = () => d.guards.requireRole("admin");
  const cid = (raw: unknown) => idParam(raw, "Customer");

  const list = async (req: Request, res: Response) => {
    const q = parse(listQuery, req.query);
    res.json({ items: await d.customers.list(q, currentUser(req).role) });
  };
  r.get("/customers", any(), list);
  r.get("/customers/search", any(), list);

  r.post("/customers", any(), async (req, res) => {
    res
      .status(201)
      .json({ customer: await d.customers.create(parse(createBody, req.body), actorOf(req)) });
  });

  r.post("/customers/import-opening", admin(), async (req, res) => {
    res.json(await d.customers.importOpening(parse(importBody, req.body), actorOf(req)));
  });

  r.get("/credit/summary", any(), async (_req, res) => {
    res.json(await d.customers.summary());
  });

  r.get("/customers/:id", any(), async (req, res) => {
    res.json({ customer: await d.customers.view(cid(req.params.id)) });
  });

  r.patch("/customers/:id", any(), async (req, res) => {
    const body = parse(patchBody, req.body);
    res.json({
      customer: await d.customers.update(
        cid(req.params.id),
        body,
        actorOf(req),
        currentUser(req).role,
      ),
    });
  });

  r.get("/customers/:id/ledger", any(), async (req, res) => {
    const q = parse(ledgerQuery, req.query);
    res.json(await d.customers.ledger(cid(req.params.id), { limit: q.limit, beforeId: q.cursor }));
  });

  r.post("/customers/:id/settlements", any(), async (req, res) => {
    const body = parse(settleBody, req.body);
    const out = await d.customers.settle(
      cid(req.params.id),
      body,
      idempotencyFrom(req, currentUser(req).id, "credit.settlement"),
      actorOf(req),
    );
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json(out.body);
  });

  r.post("/customers/:id/adjustments", admin(), async (req, res) => {
    res
      .status(201)
      .json(
        await d.customers.adjust(cid(req.params.id), parse(adjustBody, req.body), actorOf(req)),
      );
  });

  r.post("/customers/:id/writeoffs", admin(), async (req, res) => {
    res
      .status(201)
      .json(
        await d.customers.writeOff(cid(req.params.id), parse(writeoffBody, req.body), actorOf(req)),
      );
  });

  return r;
}
