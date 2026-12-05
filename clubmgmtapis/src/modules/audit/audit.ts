import type { Executor } from "../../db/client.js";
import { auditLogs } from "../../db/schema.js";

export interface AuditEntry {
  userId: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  requestId?: string | null;
}

/**
 * Writes one audit row. Always pass the caller's transaction so the audit entry
 * commits or rolls back together with the change it describes.
 */
export async function writeAudit(tx: Executor, e: AuditEntry): Promise<void> {
  await tx.insert(auditLogs).values({
    userId: e.userId,
    entityType: e.entityType,
    entityId: e.entityId,
    action: e.action,
    before: e.before ?? null,
    after: e.after ?? null,
    reason: e.reason ?? null,
    requestId: e.requestId ?? null,
  });
}

/** Who is doing something, and which request it came from. Passed into every mutating service. */
export interface Actor {
  userId: string | null;
  requestId: string | null;
}
