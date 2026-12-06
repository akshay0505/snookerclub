import { formatPaise } from "@snooker/billing-engine";

export interface DiscountRuleView {
  id: string;
  name: string;
  type: "percent" | "flat" | "rate_override";
  percentBasisPoints: number | null;
  flatAmountPaise: number | null;
  overrideRatePerHourPaise: number | null;
  scope: "all" | "table_type" | "table";
  tableTypeId: string | null;
  tableId: string | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
  status?: "active" | "scheduled" | "expired" | "off";
}

export const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** [1,2,3,4,5] → "Mon to Fri"; [0,6] → "Sat and Sun"; all → "Every day". */
export function describeDays(days: number[]) {
  const set = [...new Set(days)].sort();
  if (set.length === 7) return "Every day";
  if (!set.length) return "No days";
  // Monday-first order reads more naturally.
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => set.includes(d));
  const runs: number[][] = [];
  for (const d of order) {
    const last = runs.at(-1);
    const prev = last?.at(-1);
    if (last && prev !== undefined && (prev + 1) % 7 === d && !(prev === 0)) last.push(d);
    else runs.push([d]);
  }
  const text = runs.map((r) =>
    r.length >= 3
      ? `${DAY_SHORT[r[0]!]} to ${DAY_SHORT[r.at(-1)!]}`
      : r.map((d) => DAY_SHORT[d]).join(", "),
  );
  return text.length > 1 ? `${text.slice(0, -1).join(", ")} and ${text.at(-1)}` : text[0]!;
}

export function describeValue(
  r: Pick<
    DiscountRuleView,
    "type" | "percentBasisPoints" | "flatAmountPaise" | "overrideRatePerHourPaise"
  >,
) {
  if (r.type === "percent")
    return r.percentBasisPoints ? `${r.percentBasisPoints / 100}% off` : "…% off";
  if (r.type === "flat")
    return r.flatAmountPaise ? `${formatPaise(r.flatAmountPaise)} off once` : "₹… off once";
  return r.overrideRatePerHourPaise
    ? `${formatPaise(r.overrideRatePerHourPaise)} per hour`
    : "₹… per hour";
}

/** "Mon to Fri, 11:00 to 15:00, Medium tables, 20% off". */
export function describeRule(
  r: DiscountRuleView,
  names: { types: Map<string, string>; tables: Map<string, string> },
) {
  const where =
    r.scope === "all"
      ? "all tables"
      : r.scope === "table_type"
        ? `${names.types.get(r.tableTypeId ?? "") ?? "…"} tables`
        : (names.tables.get(r.tableId ?? "") ?? "…");
  const allDay = r.startTime === "00:00" && r.endTime === "24:00";
  const crosses = r.endTime < r.startTime ? " (next day)" : "";
  const hours = allDay ? "all day" : `${r.startTime} to ${r.endTime}${crosses}`;
  const dates =
    r.validFrom && r.validTo
      ? `, ${r.validFrom} to ${r.validTo}`
      : r.validFrom
        ? `, from ${r.validFrom}`
        : r.validTo
          ? `, until ${r.validTo}`
          : "";
  return `${describeDays(r.daysOfWeek)}, ${hours}, ${where}, ${describeValue(r)}${dates}`;
}
