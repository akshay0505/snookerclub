import type { Db } from "../../db/client.js";
import { auditRepo, type AuditFilter } from "./audit.repo.js";

export function createAuditService(deps: { db: Db }) {
  return {
    async list(f: AuditFilter) {
      const rows = await auditRepo.list(deps.db, f);
      const last = rows.at(-1);
      return {
        items: rows.map((r) => ({ ...r, at: r.at.toISOString() })),
        nextCursor: rows.length === f.limit && last ? String(last.id) : null,
      };
    },
  };
}

export type AuditService = ReturnType<typeof createAuditService>;
