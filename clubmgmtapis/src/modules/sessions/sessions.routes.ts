import { Router } from "express";
import { z } from "zod";
import { PAYMENT_METHODS } from "../../db/schema.js";
import { idempotencyFrom } from "../../lib/idempotency.js";
import { idParam, positivePaise, reason } from "../../lib/params.js";
import { actorOf } from "../../lib/request.js";
import { parse } from "../../lib/validate.js";
import { currentUser, type Guards } from "../../middleware/guards.js";
import type { BillingService } from "../billing/billing.service.js";
import type { SessionsService } from "./sessions.service.js";

const version = z.number().int().positive();
const startBody = z
  .object({
    tableId: z.uuid(),
    customerId: z.uuid().nullish(),
    walkInName: z.string().trim().max(80).nullish(),
    startedAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    (v) => !(v.customerId && v.walkInName),
    "Choose a customer or type a walk-in name, not both",
  );
const versionBody = z.object({ version: version.optional() });
const customerBody = z
  .object({
    customerId: z.uuid().nullish(),
    walkInName: z.string().trim().max(80).nullish(),
    version: version.optional(),
  })
  .refine(
    (v) => !(v.customerId && v.walkInName),
    "Choose a customer or type a walk-in name, not both",
  );
const moveBody = z.object({ tableId: z.uuid(), version: version.optional() });
const startTimeBody = z.object({ startedAt: z.iso.datetime({ offset: true }), reason, version });
const itemBody = z.object({ productId: z.uuid(), quantity: z.number().int().min(1).max(99) });
const voidBody = z.object({ reason, version: version.optional() });
export const adjustmentSchema = z.object({
  amountPaise: z.number().int().min(-100_000_000).max(100_000_000),
  reason,
});
export const paymentsSchema = z
  .array(
    z.object({
      method: z.enum(PAYMENT_METHODS),
      amountPaise: positivePaise,
      reference: z.string().trim().max(60).nullish(),
    }),
  )
  .max(5);
const closeBody = z.object({
  version,
  payments: paymentsSchema,
  adjustment: adjustmentSchema.nullish(),
  /** Apply the customer's membership minutes to this table's time. Off unless staff choose it. */
  useMembership: z.boolean().optional(),
  /** When play really ended, if staff could not close on time. Needs a reason. */
  endedAt: z.iso.datetime({ offset: true }).optional(),
  endReason: z.string().trim().max(300).optional(),
});
const previewQuery = z.object({
  endedAt: z.iso.datetime({ offset: true }).optional(),
  adjustmentPaise: z.coerce.number().int().optional(),
  adjustmentReason: z.string().max(300).optional(),
  useMembership: z.enum(["0", "1", "true", "false"]).optional(),
});
const reportQuery = z.object({ from: z.iso.date().optional(), to: z.iso.date().optional() });
const listQuery = z.object({ status: z.enum(["reopened", "held"]) });
const resumeBody = z.object({ version: version.optional(), tableId: z.uuid().optional() });

export function sessionsRoutes(d: {
  guards: Guards;
  sessions: SessionsService;
  billing: BillingService;
}) {
  const r = Router();
  const any = () => d.guards.requireRole("admin", "worker");
  const sid = (raw: unknown) => idParam(raw, "Session");

  r.get("/board", any(), async (req, res) => {
    res.json(await d.sessions.board(currentUser(req).role));
  });

  r.get("/sessions", any(), async (req, res) => {
    const { status } = parse(listQuery, req.query);
    res.json(await d.sessions.list(status, currentUser(req).role));
  });

  r.post("/sessions", any(), async (req, res) => {
    const b = parse(startBody, req.body);
    const out = await d.sessions.start(
      {
        tableId: b.tableId,
        customerId: b.customerId,
        walkInName: b.walkInName,
        startedAt: b.startedAt ? new Date(b.startedAt) : undefined,
      },
      actorOf(req),
      currentUser(req).role,
    );
    res.status(201).json(out);
  });

  r.get("/sessions/report", any(), async (req, res) => {
    res.json(await d.sessions.report(parse(reportQuery, req.query), currentUser(req).role));
  });

  r.get("/sessions/:id", any(), async (req, res) => {
    res.json(await d.sessions.view(sid(req.params.id), currentUser(req).role));
  });

  r.patch("/sessions/:id/start-time", any(), async (req, res) => {
    const b = parse(startTimeBody, req.body);
    res.json(
      await d.sessions.editStartTime(
        sid(req.params.id),
        { ...b, startedAt: new Date(b.startedAt) },
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  r.patch("/sessions/:id/customer", any(), async (req, res) => {
    const b = parse(customerBody, req.body);
    res.json(
      await d.sessions.setCustomer(
        sid(req.params.id),
        { customerId: b.customerId ?? null, walkInName: b.walkInName ?? null, version: b.version },
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  r.post("/sessions/:id/pause", any(), async (req, res) => {
    res.json(
      await d.sessions.pause(
        sid(req.params.id),
        parse(versionBody, req.body).version,
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  r.post("/sessions/:id/resume", any(), async (req, res) => {
    res.json(
      await d.sessions.resume(
        sid(req.params.id),
        parse(resumeBody, req.body),
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  r.post("/sessions/:id/hold", any(), async (req, res) => {
    res.json(
      await d.sessions.hold(
        sid(req.params.id),
        parse(versionBody, req.body).version,
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  r.post("/sessions/:id/move", any(), async (req, res) => {
    res.json(
      await d.sessions.move(
        sid(req.params.id),
        parse(moveBody, req.body),
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  r.post("/sessions/:id/items", any(), async (req, res) => {
    res
      .status(201)
      .json(
        await d.sessions.addItem(
          sid(req.params.id),
          parse(itemBody, req.body),
          actorOf(req),
          currentUser(req).role,
        ),
      );
  });

  r.delete("/sessions/:id/items/:itemId", any(), async (req, res) => {
    res.json(
      await d.sessions.removeItem(
        sid(req.params.id),
        idParam(req.params.itemId, "Item"),
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  r.get("/sessions/:id/bill-preview", any(), async (req, res) => {
    const q = parse(previewQuery, req.query);
    const adjustment = q.adjustmentPaise
      ? { amountPaise: q.adjustmentPaise, reason: q.adjustmentReason ?? "" }
      : null;
    const useMembership = q.useMembership === "1" || q.useMembership === "true";
    res.json(
      await d.billing.preview(
        sid(req.params.id),
        currentUser(req).role,
        adjustment,
        useMembership,
        q.endedAt ? new Date(q.endedAt) : undefined,
      ),
    );
  });

  r.post("/sessions/:id/close", any(), async (req, res) => {
    const user = currentUser(req);
    const b = parse(closeBody, req.body);
    const idem = idempotencyFrom(req, user.id, "session.close");
    const out = await d.billing.close(
      sid(req.params.id),
      { ...b, endedAt: b.endedAt ? new Date(b.endedAt) : undefined },
      idem,
      actorOf(req),
      user.role,
    );
    if (out.replayed) res.setHeader("Idempotent-Replayed", "true");
    res.status(out.status).json(out.body);
  });

  r.post("/sessions/:id/void", d.guards.requireRole("admin"), async (req, res) => {
    res.json(
      await d.sessions.void(
        sid(req.params.id),
        parse(voidBody, req.body),
        actorOf(req),
        currentUser(req).role,
      ),
    );
  });

  return r;
}
