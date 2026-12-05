import { Router } from "express";
import { z } from "zod";
import { DISCOUNT_SCOPES, DISCOUNT_TYPES } from "../../db/schema.js";
import { idParam, positivePaise } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import type { Guards } from "../../middleware/guards.js";
import type { DiscountsService } from "./discounts.service.js";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour)");
/** An end time may also be 24:00, the end of the day ("00:00" to "24:00" = all day). */
const endTime = z
  .string()
  .regex(
    /^(([01]\d|2[0-3]):[0-5]\d|24:00)$/,
    "Use HH:MM (24-hour), or 24:00 for the end of the day",
  );
const fields = {
  name: z.string().trim().min(1, "Name is required").max(60),
  type: z.enum(DISCOUNT_TYPES),
  percentBasisPoints: z
    .number()
    .int()
    .min(100, "At least 1%")
    .max(10_000, "At most 100%")
    .nullish(),
  flatAmountPaise: positivePaise.nullish(),
  overrideRatePerHourPaise: positivePaise.nullish(),
  scope: z.enum(DISCOUNT_SCOPES),
  tableTypeId: z.uuid().nullish(),
  tableId: z.uuid().nullish(),
  daysOfWeek: z.array(z.number().int().min(0).max(6)).min(1, "Pick at least one day").max(7),
  startTime: time,
  endTime,
  validFrom: z.iso.date().nullish(),
  validTo: z.iso.date().nullish(),
  isActive: z.boolean().optional(),
};
const timesDiffer = (v: { startTime?: string; endTime?: string }) =>
  !v.startTime || !v.endTime || v.startTime !== v.endTime;
const datesInOrder = (v: { validFrom?: string | null; validTo?: string | null }) =>
  !v.validFrom || !v.validTo || v.validFrom <= v.validTo;
const createBody = z
  .object(fields)
  .refine(timesDiffer, { message: "Start and end time must differ", path: ["endTime"] })
  .refine(datesInOrder, { message: "Valid-to must be on or after valid-from", path: ["validTo"] });
const patchBody = z
  .object(fields)
  .partial()
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update")
  .refine(timesDiffer, { message: "Start and end time must differ", path: ["endTime"] })
  .refine(datesInOrder, { message: "Valid-to must be on or after valid-from", path: ["validTo"] });
const simulateBody = z.object({
  tableId: z.uuid(),
  startedAt: z.iso.datetime({ offset: true }),
  endedAt: z.iso.datetime({ offset: true }),
  pauses: z
    .array(
      z.object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) }),
    )
    .max(20)
    .default([]),
  includeRuleIds: z.array(z.uuid()).max(20).optional(),
});

export function discountsRoutes(d: { guards: Guards; discounts: DiscountsService }) {
  const r = Router();
  const admin = () => d.guards.requireRole("admin");
  const did = (raw: unknown) => idParam(raw, "Discount");

  r.get("/discounts", admin(), async (_req, res) => {
    res.json({ items: await d.discounts.list() });
  });

  // Names only, so workers may see which offer is running on which table.
  r.get("/discounts/active-now", d.guards.requireRole("admin", "worker"), async (_req, res) => {
    res.json({ items: await d.discounts.activeNow() });
  });

  r.post("/discounts/simulate", admin(), async (req, res) => {
    const b = parse(simulateBody, req.body);
    res.json(
      await d.discounts.simulate({
        tableId: b.tableId,
        startedAt: new Date(b.startedAt),
        endedAt: new Date(b.endedAt),
        pauses: b.pauses.map((p) => ({ from: new Date(p.from), to: new Date(p.to) })),
        includeRuleIds: b.includeRuleIds,
      }),
    );
  });

  r.post("/discounts", admin(), async (req, res) => {
    res.status(201).json(await d.discounts.create(parse(createBody, req.body), actorOf(req)));
  });

  r.patch("/discounts/:id", admin(), async (req, res) => {
    res.json(
      await d.discounts.update(did(req.params.id), parse(patchBody, req.body), actorOf(req)),
    );
  });

  r.post("/discounts/:id/toggle", admin(), async (req, res) => {
    res.json(await d.discounts.toggle(did(req.params.id), actorOf(req)));
  });

  return r;
}
