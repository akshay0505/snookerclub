import { eq } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { clubSettings, type ClubSettings } from "../../db/schema.js";

/** Thresholds for the dashboard insight cards. Stored values override these. */
export const INSIGHT_DEFAULTS = {
  /** "Heavy credit today": credit given above this multiple of the usual same-weekday figure. */
  heavyCreditMultiple: 2,
  /** "Near credit limit": using at least this percentage of the limit. */
  nearLimitPercent: 90,
  /** "Running out": projected to run out within this many days. */
  runOutDays: 3,
  /** "Quiet slot": utilisation below this percentage... */
  quietUtilisationPercent: 25,
  /** ...for a run of at least this many hours. */
  quietMinHours: 3,
  /** "Today versus normal": more than this percentage above or below. */
  todayVsNormalPercent: 20,
  /** "Cash difference": a day-end difference larger than this... */
  cashDifferencePaise: 10_000,
  /** ...on at least this many days in the last 7. */
  cashDifferenceDays: 2,
  /** "Unusual voids or reopens": more than this many today (or double the usual). */
  voidsPerDay: 3,
  /** "Minutes expiring": within this many days. */
  expiringDays: 7,
  /** "Dead stock": in stock with no sale for this many days. */
  deadStockDays: 30,
  /** "At-risk dues": overdue and no visit for this many days. */
  atRiskNoVisitDays: 30,
} as const;
export type InsightSettings = { -readonly [K in keyof typeof INSIGHT_DEFAULTS]: number };

export function insightSettingsOf(s: ClubSettings): InsightSettings {
  const stored = (s.insightSettings ?? {}) as Partial<InsightSettings>;
  const out = { ...INSIGHT_DEFAULTS } as InsightSettings;
  for (const k of Object.keys(INSIGHT_DEFAULTS) as (keyof InsightSettings)[]) {
    if (typeof stored[k] === "number" && Number.isFinite(stored[k])) out[k] = stored[k];
  }
  return out;
}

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
        | "clubName"
        | "timezone"
        | "businessDayCutoffHour"
        | "billPrefix"
        | "allowNegativeStock"
        | "openingTime"
        | "closingTime"
        | "creditOverdueDays"
        | "creditTargetPaise"
        | "insightSettings"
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
    openingTime: s.openingTime,
    closingTime: s.closingTime,
    creditOverdueDays: s.creditOverdueDays,
    creditTargetPaise: s.creditTargetPaise,
    insightSettings: insightSettingsOf(s),
    updatedAt: s.updatedAt.toISOString(),
  };
}
