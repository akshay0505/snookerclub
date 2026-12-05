import { and, eq, isNull } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { refreshTokens, type RefreshTokenRow } from "../../db/schema.js";

export const refreshTokensRepo = {
  async insert(
    db: Executor,
    v: {
      jti: string;
      userId: string;
      familyId: string;
      expiresAt: Date;
      userAgent: string | null;
      ip: string | null;
    },
  ): Promise<void> {
    await db.insert(refreshTokens).values(v);
  },

  async findForUpdate(db: Executor, jti: string): Promise<RefreshTokenRow | undefined> {
    const [row] = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.jti, jti))
      .limit(1)
      .for("update");
    return row;
  },

  async markUsed(db: Executor, jti: string, replacedBy: string): Promise<void> {
    const now = new Date();
    await db
      .update(refreshTokens)
      .set({ usedAt: now, replacedBy, updatedAt: now })
      .where(eq(refreshTokens.jti, jti));
  },

  async revokeFamily(db: Executor, familyId: string): Promise<void> {
    const now = new Date();
    await db
      .update(refreshTokens)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
  },

  async revokeAllForUser(db: Executor, userId: string): Promise<void> {
    const now = new Date();
    await db
      .update(refreshTokens)
      .set({ revokedAt: now, updatedAt: now })
      .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
  },
};
