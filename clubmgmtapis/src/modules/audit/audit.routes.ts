import { Router } from "express";
import { z } from "zod";
import { parse } from "../../lib/validate.js";
import type { Guards } from "../../middleware/guards.js";
import type { AuditService } from "./audit.service.js";

const query = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  userId: z.uuid().optional(),
  entityType: z.string().max(50).optional(),
  entityId: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.coerce.number().int().positive().optional(),
});

export function auditRoutes(d: { guards: Guards; audit: AuditService }) {
  const r = Router();
  r.get("/", d.guards.requireRole("admin"), async (req, res) => {
    const q = parse(query, req.query);
    res.json(
      await d.audit.list({
        from: q.from ? new Date(q.from) : undefined,
        to: q.to ? new Date(q.to) : undefined,
        userId: q.userId,
        entityType: q.entityType || undefined,
        entityId: q.entityId || undefined,
        beforeId: q.cursor,
        limit: q.limit,
      }),
    );
  });
  return r;
}
