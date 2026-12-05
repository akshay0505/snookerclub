import { Router } from "express";
import { sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import type { Guards } from "../../middleware/guards.js";

export function healthRoutes(d: { guards: Guards; db: Db }) {
  const r = Router();

  r.get("/healthz", d.guards.publicRoute(), (_req, res) => {
    res.json({ status: "ok" });
  });

  r.get("/readyz", d.guards.publicRoute(), async (req, res) => {
    try {
      await d.db.execute(sql`select 1`);
      res.json({ status: "ok", db: "ok" });
    } catch (err) {
      req.log.warn({ err }, "readiness check failed");
      res
        .status(503)
        .json({ error: { code: "NOT_READY", message: "Database unreachable", details: {} } });
    }
  });

  return r;
}
