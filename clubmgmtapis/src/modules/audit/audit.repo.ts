import { and, desc, eq, gte, lt, type SQL } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { auditLogs, users } from "../../db/schema.js";

export interface AuditFilter {
  from?: Date;
  to?: Date;
  userId?: string;
  entityType?: string;
  entityId?: string;
  beforeId?: number;
  limit: number;
}

export const auditRepo = {
  list(db: Executor, f: AuditFilter) {
    const where: SQL[] = [];
    if (f.from) where.push(gte(auditLogs.at, f.from));
    if (f.to) where.push(lt(auditLogs.at, f.to));
    if (f.userId) where.push(eq(auditLogs.userId, f.userId));
    if (f.entityType) where.push(eq(auditLogs.entityType, f.entityType));
    if (f.entityId) where.push(eq(auditLogs.entityId, f.entityId));
    if (f.beforeId) where.push(lt(auditLogs.id, f.beforeId));
    return db
      .select({
        id: auditLogs.id,
        at: auditLogs.at,
        userId: auditLogs.userId,
        userName: users.name,
        entityType: auditLogs.entityType,
        entityId: auditLogs.entityId,
        action: auditLogs.action,
        before: auditLogs.before,
        after: auditLogs.after,
        reason: auditLogs.reason,
        requestId: auditLogs.requestId,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(and(...where))
      .orderBy(desc(auditLogs.id))
      .limit(f.limit);
  },
};
