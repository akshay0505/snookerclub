import { businessDate, type BillLine } from "@snooker/billing-engine";
import { sql, type SQL } from "drizzle-orm";
import type { Executor } from "../../db/client.js";
import type { Role } from "../../db/schema.js";
import { forbidden, unprocessable } from "../../lib/errors.js";
import { settingsRepo } from "../settings/settings.repo.js";
import { estimate, loadSession } from "./billing-input.js";
import { sessionsRepo } from "./sessions.repo.js";

/** Longest range one report may cover, in days. */
export const MAX_REPORT_DAYS = 31;

type LineLike = Pick<BillLine, "lineType" | "description" | "quantity" | "amountPaise" | "meta">;

export interface SessionReportRow {
  sessionId: string;
  billId: string | null;
  billNumber: string | null;
  /** "closed" for a paid bill; otherwise the live session's status (no bill yet). */
  status: "closed" | "open" | "paused" | "held" | "reopened";
  businessDate: string;
  customerName: string;
  tables: string[];
  startedAt: string;
  endedAt: string | null;
  playedMinutes: number;
  tableChargePaise: number;
  /** Membership minutes used, and their value (negative, off the table charge). */
  freeMinutes: number;
  membershipPaise: number;
  /** Offer discount (negative). */
  discountPaise: number;
  items: { name: string; quantity: number; amountPaise: number }[];
  itemsPaise: number;
  /** Manual adjustment plus the round-off to whole rupees. */
  adjustmentPaise: number;
  totalPaise: number;
  cashPaise: number;
  upiPaise: number;
  creditPaise: number;
  paymentMethods: string[];
}

const ids = (list: string[]) =>
  sql.join(
    list.map((id) => sql`${id}`),
    sql`, `,
  );

async function rows<T>(db: Executor, q: SQL): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

/** Bill lines summed into the report's columns. */
function fromLines(lines: LineLike[]) {
  const sum = (types: string[]) =>
    lines.filter((l) => types.includes(l.lineType)).reduce((s, l) => s + l.amountPaise, 0);
  const items = new Map<string, { name: string; quantity: number; amountPaise: number }>();
  for (const l of lines.filter((x) => x.lineType === "item")) {
    const it = items.get(l.description) ?? { name: l.description, quantity: 0, amountPaise: 0 };
    it.quantity += l.quantity;
    it.amountPaise += l.amountPaise;
    items.set(l.description, it);
  }
  // Table lines are priced on paid minutes only; their meta says how many were free and at what
  // rate. Show the full table charge, and the membership minutes' value taken off it.
  let freeMinutes = 0;
  let freeValue = 0;
  for (const l of lines.filter((x) => x.lineType === "table")) {
    const meta = (l.meta ?? {}) as { freeMinutes?: number; ratePerHourPaise?: number };
    const m = Number(meta.freeMinutes ?? 0);
    freeMinutes += m;
    freeValue += Math.round((m * Number(meta.ratePerHourPaise ?? 0)) / 60);
  }
  return {
    tableChargePaise: sum(["table"]) + freeValue,
    freeMinutes,
    membershipPaise: -freeValue,
    discountPaise: sum(["discount"]),
    items: [...items.values()],
    itemsPaise: sum(["item"]),
    adjustmentPaise: sum(["adjustment", "round_off"]),
  };
}

const minutesOf = (segs: { startedAt: Date; endedAt: Date | null }[], now: Date) =>
  Math.floor(
    segs.reduce((s, g) => s + ((g.endedAt ?? now).getTime() - g.startedAt.getTime()), 0) / 60_000,
  );

/**
 * Every table session in a range of business days: paid sessions from their bills, plus the
 * sessions still running, paused or stopped (estimates, no payment yet) when the range
 * includes today. Newest first.
 */
export async function sessionReport(
  db: Executor,
  at: Date,
  f: { from?: string; to?: string },
  role: Role,
) {
  const s = await settingsRepo.get(db);
  const today = businessDate(at, s.timezone, s.businessDayCutoffHour);
  const from = f.from ?? today;
  const to = f.to ?? from;
  if (from > to) throw unprocessable("BAD_RANGE", "The start date is after the end date");
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_REPORT_DAYS)
    throw unprocessable("RANGE_TOO_LONG", `Pick at most ${MAX_REPORT_DAYS} days`);
  if (role !== "admin" && (from !== today || to !== today))
    throw forbidden("DATE_NOT_ALLOWED", "Workers can only see today's sessions");

  const bills = await rows<{
    id: string;
    bill_number: string;
    business_date: string;
    customer_name: string | null;
    total_paise: number;
    session_id: string;
    started_at: string;
    ended_at: string | null;
  }>(
    db,
    sql`select b.id, b.bill_number, b.business_date::text as business_date, b.customer_name,
          b.total_paise, s.id as session_id, s.started_at, s.ended_at
        from bills b join sessions s on s.id = b.session_id
        where b.kind = 'session' and b.status = 'paid'
          and b.business_date between ${from} and ${to}
        order by b.closed_at desc`,
  );

  const out: SessionReportRow[] = [];
  if (bills.length) {
    const billIds = bills.map((b) => b.id);
    const sessionIds = bills.map((b) => b.session_id);
    const [lines, pays, segs] = [
      await rows<LineLike & { bill_id: string; line_type: string; amount_paise: number }>(
        db,
        sql`select bill_id, line_type, description, quantity, amount_paise, meta
            from bill_lines where bill_id in (${ids(billIds)}) order by line_no`,
      ),
      await rows<{ bill_id: string; method: string; amount_paise: number }>(
        db,
        sql`select bill_id, method, amount_paise from payments
            where reversed_at is null and bill_id in (${ids(billIds)})`,
      ),
      await rows<{ session_id: string; name: string; started_at: string; ended_at: string | null }>(
        db,
        sql`select g.session_id, t.name, g.started_at, g.ended_at
            from session_segments g join snooker_tables t on t.id = g.table_id
            where g.session_id in (${ids(sessionIds)}) order by g.started_at`,
      ),
    ];
    for (const b of bills) {
      const own = lines
        .filter((l) => l.bill_id === b.id)
        .map((l) => ({
          lineType: l.line_type as BillLine["lineType"],
          description: l.description,
          quantity: Number(l.quantity),
          amountPaise: Number(l.amount_paise),
          meta: l.meta,
        }));
      const bp = pays.filter((p) => p.bill_id === b.id);
      const paid = (m: string) =>
        bp.filter((p) => p.method === m).reduce((s, p) => s + Number(p.amount_paise), 0);
      const ss = segs
        .filter((g) => g.session_id === b.session_id)
        .map((g) => ({
          name: g.name,
          startedAt: new Date(g.started_at),
          endedAt: g.ended_at ? new Date(g.ended_at) : null,
        }));
      out.push({
        sessionId: b.session_id,
        billId: b.id,
        billNumber: b.bill_number,
        status: "closed",
        businessDate: b.business_date,
        customerName: b.customer_name ?? "Walk-in",
        tables: [...new Set(ss.map((g) => g.name))],
        startedAt: new Date(b.started_at).toISOString(),
        endedAt: b.ended_at ? new Date(b.ended_at).toISOString() : null,
        playedMinutes: minutesOf(ss, at),
        ...fromLines(own),
        totalPaise: Number(b.total_paise),
        cashPaise: paid("cash"),
        upiPaise: paid("upi"),
        creditPaise: paid("credit"),
        paymentMethods: [...new Set(bp.map((p) => p.method))],
      });
    }
  }

  // Not billed yet: shown with an estimate so the day's list is complete.
  if (from <= today && to >= today) {
    const live = await sessionsRepo.listByStatus(db, ["open", "paused", "held", "reopened"]);
    for (const x of live.reverse()) {
      const l = await loadSession(db, x, at);
      const est = estimate(l, at);
      out.unshift({
        sessionId: x.id,
        billId: null,
        billNumber: null,
        status: x.status as SessionReportRow["status"],
        businessDate: today,
        customerName: l.customerName,
        tables: [...new Set(l.segments.map((g) => g.tableName))],
        startedAt: x.startedAt.toISOString(),
        endedAt: null,
        playedMinutes: minutesOf(l.segments, at),
        ...fromLines(est.lines),
        totalPaise: est.totalPaise,
        cashPaise: 0,
        upiPaise: 0,
        creditPaise: 0,
        paymentMethods: [],
      });
    }
  }

  const paidRows = out.filter((r) => r.status === "closed");
  const total = (k: keyof SessionReportRow) =>
    paidRows.reduce((sum, r) => sum + (r[k] as number), 0);
  return {
    from,
    to,
    today,
    rows: out,
    /** Paid sessions only; running ones are estimates and left out. */
    totals: {
      sessions: paidRows.length,
      playedMinutes: total("playedMinutes"),
      tableChargePaise: total("tableChargePaise"),
      freeMinutes: total("freeMinutes"),
      membershipPaise: total("membershipPaise"),
      discountPaise: total("discountPaise"),
      itemsPaise: total("itemsPaise"),
      adjustmentPaise: total("adjustmentPaise"),
      totalPaise: total("totalPaise"),
      cashPaise: total("cashPaise"),
      upiPaise: total("upiPaise"),
      creditPaise: total("creditPaise"),
    },
  };
}
