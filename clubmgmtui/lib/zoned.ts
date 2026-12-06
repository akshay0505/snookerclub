/** Offset (ms) of a time zone from UTC at a given instant, e.g. +5:30 for India. */
function offsetAt(utcMs: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return (
    Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) -
    utcMs
  );
}

/**
 * The instant at which the clock in `timeZone` shows `date` (YYYY-MM-DD) `time` (HH:MM).
 * Uses the club's zone, never the browser's.
 */
export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const [y, mo, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const wall = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  let utc = wall - offsetAt(wall, timeZone);
  utc = wall - offsetAt(utc, timeZone); // second pass settles daylight-saving edges
  return new Date(utc);
}

/** Today's date in a time zone, YYYY-MM-DD. */
export function todayIn(timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** The club-local date (YYYY-MM-DD) and 24-hour time (HH:MM) at an instant. */
export function clubClock(ms: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    time: `${get("hour")}:${get("minute")}`,
  };
}

/**
 * The most recent instant (not in the future) at which the club clock showed `time` (HH:MM):
 * today, or yesterday when that time has not come yet today (a game started at 11:50 pm,
 * entered at 12:10 am).
 */
export function lastOccurrence(time: string, nowMs: number, timeZone: string): Date {
  const today = clubClock(nowMs, timeZone).date;
  const at = zonedToUtc(today, time, timeZone);
  if (at.getTime() <= nowMs + 60_000) return at;
  const [y, m, d] = today.split("-").map(Number);
  const yesterday = new Date(Date.UTC(y!, m! - 1, d! - 1)).toISOString().slice(0, 10);
  return zonedToUtc(yesterday, time, timeZone);
}

/** "10:05 AM" in the club's time zone. */
export function clockText(iso: string | number, timeZone: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(new Date(iso))
    .toUpperCase();
}
