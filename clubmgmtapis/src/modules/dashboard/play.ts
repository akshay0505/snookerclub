import { sql } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import { rows } from "./context.js";
import { addDays, businessDateOf, dayStart, tzOffsetMs, type Clock } from "./days.js";

/**
 * "Hours run": the time tables actually ran, from session segments. Paused time is not a
 * segment, voided sessions are left out, a running segment counts up to now, and a segment
 * crossing the cut-off hour is split between the two business days.
 */
export interface PlaySegment {
  sessionId: string;
  customerId: string | null;
  tableId: string;
  tableName: string;
  tableTypeId: string;
  tableTypeName: string;
  start: number;
  end: number;
}

/** Segments overlapping [from, to), clipped to it. Running ones end at `now`. */
export async function segmentsBetween(
  db: Executor,
  from: Date,
  to: Date,
  now: Date,
): Promise<PlaySegment[]> {
  const raw = await rows<{
    session_id: string;
    customer_id: string | null;
    table_id: string;
    table_name: string;
    table_type_id: string;
    table_type_name: string;
    started_at: Date;
    ended_at: Date | null;
  }>(
    db,
    sql`select g.session_id, s.customer_id, g.table_id, t.name as table_name, g.table_type_id,
               tt.name as table_type_name, g.started_at, g.ended_at
        from session_segments g
        join sessions s on s.id = g.session_id
        join snooker_tables t on t.id = g.table_id
        join table_types tt on tt.id = g.table_type_id
        where s.status <> 'void'
          and g.started_at < ${to.toISOString()}
          and coalesce(g.ended_at, ${now.toISOString()}::timestamptz) > ${from.toISOString()}
        order by g.started_at`,
  );
  const lo = from.getTime();
  const hi = Math.min(to.getTime(), now.getTime());
  return raw
    .map((r) => ({
      sessionId: r.session_id,
      customerId: r.customer_id,
      tableId: r.table_id,
      tableName: r.table_name,
      tableTypeId: r.table_type_id,
      tableTypeName: r.table_type_name,
      start: Math.max(lo, new Date(r.started_at).getTime()),
      end: Math.min(hi, r.ended_at ? new Date(r.ended_at).getTime() : now.getTime()),
    }))
    .filter((s) => s.end > s.start);
}

/** Splits an interval at each business-day cut-off: [business date, seconds] pieces. */
export function splitByBusinessDay(start: number, end: number, clock: Clock) {
  const out: { date: string; seconds: number }[] = [];
  let t = start;
  let date = businessDateOf(new Date(t), clock);
  while (t < end) {
    const next = dayStart(addDays(date, 1), clock).getTime();
    const stop = Math.min(end, next);
    out.push({ date, seconds: Math.round((stop - t) / 1000) });
    t = stop;
    date = addDays(date, 1);
  }
  return out;
}

/** Splits an interval at each club-local hour: [weekday, hour, seconds] pieces. */
export function splitByLocalHour(start: number, end: number, timeZone: string) {
  const out: { weekday: number; hour: number; seconds: number }[] = [];
  let t = start;
  while (t < end) {
    const off = tzOffsetMs(new Date(t), timeZone);
    const local = t + off;
    const nextLocal = Math.floor(local / 3_600_000 + 1) * 3_600_000;
    const stop = Math.min(end, nextLocal - off);
    const d = new Date(local);
    out.push({ weekday: d.getUTCDay(), hour: d.getUTCHours(), seconds: (stop - t) / 1000 });
    t = stop;
  }
  return out;
}

/** Seconds played per business date, with per-table and per-type breakdowns. */
export function hoursByDay(segments: PlaySegment[], clock: Clock) {
  const byDay = new Map<string, number>();
  const byTable = new Map<string, { tableId: string; name: string; seconds: number }>();
  const byType = new Map<string, { tableTypeId: string; name: string; seconds: number }>();
  for (const s of segments) {
    for (const p of splitByBusinessDay(s.start, s.end, clock)) {
      byDay.set(p.date, (byDay.get(p.date) ?? 0) + p.seconds);
    }
    const secs = Math.round((s.end - s.start) / 1000);
    const t = byTable.get(s.tableId) ?? { tableId: s.tableId, name: s.tableName, seconds: 0 };
    t.seconds += secs;
    byTable.set(s.tableId, t);
    const y = byType.get(s.tableTypeId) ?? {
      tableTypeId: s.tableTypeId,
      name: s.tableTypeName,
      seconds: 0,
    };
    y.seconds += secs;
    byType.set(s.tableTypeId, y);
  }
  return { byDay, byTable: [...byTable.values()], byType: [...byType.values()] };
}

export const totalSeconds = (segments: PlaySegment[]) =>
  Math.round(segments.reduce((s, g) => s + (g.end - g.start), 0) / 1000);

/** Minutes as "7 h 40 m". */
export function hoursText(seconds: number) {
  const m = Math.floor(seconds / 60);
  return `${Math.floor(m / 60)} h ${m % 60} m`;
}
