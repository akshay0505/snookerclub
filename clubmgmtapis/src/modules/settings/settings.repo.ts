import { eq } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { clubSettings, type ClubSettings } from "../../db/schema.js";

export const settingsRepo = {
  /** The row is created by migration 0000; insert defensively in case it is missing. */
  async get(db: Executor, forUpdate = false): Promise<ClubSettings> {
    const q = db.select().from(clubSettings).where(eq(clubSettings.id, 1)).limit(1);
    const [row] = forUpdate ? await q.for("update") : await q;
    if (row) return row;
    await db.insert(clubSettings).values({ id: 1 }).onConflictDoNothing();
    const [created] = await db.select().from(clubSettings).where(eq(clubSettings.id, 1)).limit(1);
    return created!;
  },

  async update(
    db: Executor,
    values: Partial<
      Pick<
        ClubSettings,
        "clubName" | "timezone" | "businessDayCutoffHour" | "billPrefix" | "allowNegativeStock"
      >
    >,
    updatedBy: string,
  ): Promise<ClubSettings> {
    const [row] = await db
      .update(clubSettings)
      .set({ ...values, updatedBy, updatedAt: new Date() })
      .where(eq(clubSettings.id, 1))
      .returning();
    return row!;
  },
};

export function publicSettings(s: ClubSettings) {
  return {
    clubName: s.clubName,
    timezone: s.timezone,
    businessDayCutoffHour: s.businessDayCutoffHour,
    billPrefix: s.billPrefix,
    allowNegativeStock: s.allowNegativeStock,
    updatedAt: s.updatedAt.toISOString(),
  };
}
