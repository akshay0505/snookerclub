import {
  computeBill,
  type DiscountRule,
  type FreeMinuteLot,
  type AdjustmentInput,
  type BillInput,
  type BillResult,
  type RoundingRule,
} from "@snooker/billing-engine";
import type { Executor } from "../../db/client.js";
import type { Role, Session } from "../../db/schema.js";
import { catalogRepo } from "../catalog/catalog.repo.js";
import { activeDiscountRules } from "../discounts/discounts.rules.js";
import { settingsRepo } from "../settings/settings.repo.js";
import { customersRepo } from "../customers/customers.repo.js";
import { usableLots } from "../membership/minutes-ledger.js";
import { sessionsRepo } from "./sessions.repo.js";

export type SegmentView = Awaited<ReturnType<typeof sessionsRepo.segments>>[number];
export type ItemRow = Awaited<ReturnType<typeof sessionsRepo.items>>[number];

export interface LoadedSession {
  session: Session;
  segments: SegmentView[];
  items: ItemRow[];
  rounding: RoundingRule | null;
  customer: { id: string; name: string; phone: string | null } | null;
  customerName: string;
  table: { id: string; name: string } | null;
  /** Active discount rules and the club time zone, for the discount step. */
  discountRules: DiscountRule[];
  timeZone: string;
  /** A saved, active member's unexpired membership minutes; empty for walk-ins. */
  freeMinuteLots: FreeMinuteLot[];
}

/**
 * Loads everything the billing engine needs for a session. Rounding comes from the
 * table type of the FINAL segment (current settings), rates from each segment's snapshot.
 */
export async function loadSession(
  db: Executor,
  session: Session,
  at: Date = new Date(),
): Promise<LoadedSession> {
  // Sequential on purpose: `db` may be a transaction, and one connection runs one query at a time.
  const segments = await sessionsRepo.segments(db, session.id);
  const items = await sessionsRepo.items(db, session.id);
  const customer = await sessionsRepo.customerName(db, session.customerId);
  const table = await catalogRepo.findTable(db, session.tableId);
  const discountRules = await activeDiscountRules(db);
  const { timezone } = await settingsRepo.get(db);
  const member = session.customerId
    ? await customersRepo.findById(db, session.customerId)
    : undefined;
  const freeMinuteLots = member?.isActive ? await usableLots(db, member.id, at) : [];
  const last = segments.at(-1);
  const type = last ? await catalogRepo.findTableType(db, last.tableTypeId) : undefined;
  const rounding: RoundingRule | null = type
    ? {
        stepMinutes: type.roundingStepMinutes,
        mode: type.roundingMode,
        minChargeMinutes: type.minChargeMinutes,
      }
    : null;
  return {
    session,
    segments,
    items,
    rounding,
    customer,
    customerName: customer?.name ?? session.walkInName ?? "Walk-in",
    table: table ? { id: table.id, name: table.name } : null,
    discountRules,
    timeZone: timezone,
    freeMinuteLots,
  };
}

export function engineInput(
  l: LoadedSession,
  now: Date,
  adjustment?: AdjustmentInput | null,
  /** Membership minutes are used only when staff choose to apply them. */
  useMembership = false,
): BillInput {
  return {
    now,
    rounding: l.rounding,
    adjustment: adjustment ?? null,
    discounts: l.discountRules,
    timeZone: l.timeZone,
    freeMinuteLots: useMembership ? l.freeMinuteLots : [],
    segments: l.segments.map((s) => ({
      tableId: s.tableId,
      tableName: s.tableName,
      tableTypeId: s.tableTypeId,
      tableTypeName: s.tableTypeName,
      ratePerHourPaise: s.ratePerHourPaise,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
    })),
    items: l.items.map(({ item }) => ({
      productId: item.productId,
      name: item.productName,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      unitCostPaise: item.unitCostPaise,
    })),
  };
}

export function estimate(l: LoadedSession, now: Date): BillResult {
  return computeBill(engineInput(l, now));
}

/**
 * What workers may see of a line: no cost, and for a discount only its minutes, never the
 * rule's definition or the other rules that were considered.
 */
export function lineForWorker<L extends { lineType: string; meta: unknown }>(line: L): L {
  if (line.lineType !== "discount") return line;
  const meta = (line.meta ?? {}) as Record<string, unknown>;
  return { ...line, meta: { discountedMinutes: meta.discountedMinutes } };
}

/** Removes cost figures and discount rule details for workers. */
export function billResultFor(role: Role, r: BillResult) {
  if (role === "admin") return r;
  return { ...r, lines: r.lines.map((line) => lineForWorker({ ...line, unitCostPaise: null })) };
}

/** Plain JSON for the API. Workers never see cost. */
export function sessionView(l: LoadedSession, role: Role, now: Date) {
  const s = l.session;
  const live =
    s.status === "open" || s.status === "paused" || s.status === "reopened" || s.status === "held";
  return {
    id: s.id,
    status: s.status,
    version: s.version,
    tableId: s.tableId,
    tableName: l.table?.name ?? null,
    customer: l.customer,
    customerName: l.customerName,
    walkInName: s.walkInName,
    startedAt: s.startedAt.toISOString(),
    endedAt: s.endedAt?.toISOString() ?? null,
    voidReason: s.voidReason,
    rounding: l.rounding,
    segments: l.segments.map((seg) => ({
      id: seg.id,
      tableId: seg.tableId,
      tableName: seg.tableName,
      tableTypeName: seg.tableTypeName,
      ratePerHourPaise: seg.ratePerHourPaise,
      startedAt: seg.startedAt.toISOString(),
      endedAt: seg.endedAt?.toISOString() ?? null,
    })),
    items: l.items.map(({ item, addedByName }) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      quantity: item.quantity,
      unitPricePaise: item.unitPricePaise,
      ...(role === "admin" ? { unitCostPaise: item.unitCostPaise } : {}),
      amountPaise: item.quantity * item.unitPricePaise,
      addedAt: item.addedAt.toISOString(),
      addedByName,
      fromCounterTab: item.sourceCounterOrderId !== null,
    })),
    estimate: live ? billResultFor(role, estimate(l, now)) : null,
    /** Membership minutes the customer could apply at close on this table type. */
    membershipMinutes: live ? membershipMinutesFor(l) : 0,
  };
}

/** Membership minutes this session's current table type can use (type-matched or any table). */
export function membershipMinutesFor(l: LoadedSession) {
  const typeId = l.segments.at(-1)?.tableTypeId;
  return l.freeMinuteLots
    .filter((lot) => lot.tableTypeId === null || lot.tableTypeId === typeId)
    .reduce((s, lot) => s + lot.minutesRemaining, 0);
}
