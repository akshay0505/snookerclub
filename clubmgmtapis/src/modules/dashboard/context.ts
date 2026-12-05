import type { SQL } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import type { ClubSettings } from "../../db/schema.js";
import { badRequest } from "../../lib/errors.js";
import {
  insightSettingsOf,
  settingsRepo,
  type InsightSettings,
} from "../settings/settings.repo.js";
import { addDays, businessDateOf, daysBetween, type Clock } from "./days.js";

/** Everything a dashboard figure needs to know about "now" and the club's settings. */
export interface DashCtx {
  now: Date;
  clock: Clock;
  today: string;
  settings: ClubSettings;
  overdueDays: number;
  thresholds: InsightSettings;
  /** Opening hours used for utilisation; null opening = open 24 hours (the screen says so). */
  openingHours: { opening: string; closing: string; hoursPerDay: number } | null;
}

export async function loadCtx(db: Executor, now: Date): Promise<DashCtx> {
  const settings = await settingsRepo.get(db);
  const clock = { timeZone: settings.timezone, cutoffHour: settings.businessDayCutoffHour };
  let openingHours: DashCtx["openingHours"] = null;
  if (settings.openingTime && settings.closingTime) {
    const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    let span = mins(settings.closingTime) - mins(settings.openingTime);
    if (span <= 0) span += 24 * 60;
    openingHours = {
      opening: settings.openingTime,
      closing: settings.closingTime,
      hoursPerDay: span / 60,
    };
  }
  return {
    now,
    clock,
    today: businessDateOf(now, clock),
    settings,
    overdueDays: settings.creditOverdueDays,
    thresholds: insightSettingsOf(settings),
    openingHours,
  };
}

/** Raw rows from a SQL query. */
export async function rows<T>(db: Executor, q: SQL): Promise<T[]> {
  const res = await db.execute(q);
  return res.rows as T[];
}

export const num = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

/** A date range from a query, checked and capped. Defaults to the last `defaultDays` days. */
export function rangeOf(
  ctx: DashCtx,
  q: { from?: string; to?: string },
  defaultDays: number,
  maxDays = 400,
): { from: string; to: string } {
  const to = q.to ?? ctx.today;
  const from = q.from ?? addDays(to, -(defaultDays - 1));
  if (from > to) throw badRequest("BAD_RANGE", "The start date is after the end date");
  if (daysBetween(from, to) > maxDays)
    throw badRequest("RANGE_TOO_LONG", `Pick at most ${maxDays} days`);
  return { from, to };
}

export const pct = (part: number, whole: number) =>
  whole > 0 ? Math.round((part / whole) * 1000) / 10 : null;
