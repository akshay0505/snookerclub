import { businessDate } from "@snooker/billing-engine";

/**
 * Business-day arithmetic. A business date "2026-03-10" with a 6 am cut-off runs from
 * 2026-03-10 06:00 to 2026-03-11 06:00 club time. Dates are "YYYY-MM-DD" strings throughout.
 */
export interface Clock {
  timeZone: string;
  cutoffHour: number;
}

/** Club-local wall-clock time minus UTC, in milliseconds, at this instant. */
export function tzOffsetMs(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const n = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return wall - Math.floor(at.getTime() / 1000) * 1000;
}

/** The instant a club-local wall-clock time happens (for example 2026-03-10 06:00). */
export function zonedInstant(date: string, hour: number, minute: number, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const wall = Date.UTC(y, m - 1, d, hour, minute);
  let guess = wall - tzOffsetMs(new Date(wall), timeZone);
  // A second pass settles days when the offset changes (daylight saving).
  guess = wall - tzOffsetMs(new Date(guess), timeZone);
  return new Date(guess);
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** "2026-03" → "2026-03-01"; month arithmetic on the first of the month. */
export function addMonths(month: string, n: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

export function dayStart(date: string, c: Clock): Date {
  return zonedInstant(date, c.cutoffHour, 0, c.timeZone);
}

/** [start, end) of a business date. */
export function dayRange(date: string, c: Clock): { start: Date; end: Date } {
  return { start: dayStart(date, c), end: dayStart(addDays(date, 1), c) };
}

export function businessDateOf(at: Date, c: Clock): string {
  return businessDate(at, c.timeZone, c.cutoffHour);
}

/** Club-local hour (0–23) and weekday of an instant. */
export function localHourAndWeekday(at: Date, timeZone: string): { hour: number; weekday: number } {
  const local = new Date(at.getTime() + tzOffsetMs(at, timeZone));
  return { hour: local.getUTCHours(), weekday: local.getUTCDay() };
}

/** Every date from `from` to `to`, both included. */
export function dateList(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
