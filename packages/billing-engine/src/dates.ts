/**
 * Business date (YYYY-MM-DD) for a moment: the club-local date of (moment − cut-off hours).
 * With a 6 am cut-off, a bill closed at 1 am belongs to the previous day.
 */
export function businessDate(at: Date | string, timeZone: string, cutoffHour: number): string {
  const d = at instanceof Date ? at : new Date(at);
  const shifted = new Date(d.getTime() - cutoffHour * 3_600_000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(shifted);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}
