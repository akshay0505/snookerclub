export type RoundingMode = "up" | "nearest";
export const ROUNDING_STEPS = [1, 5, 10, 15, 30] as const;
export const ROUNDING_MODES: readonly RoundingMode[] = ["up", "nearest"];

/** Per table type. For a session that moved tables, the final segment's table type rule applies. */
export interface RoundingRule {
  stepMinutes: number;
  mode: RoundingMode;
  minChargeMinutes: number;
}

/** One stretch of play on one table at one snapshotted rate. `endedAt: null` = still running. */
export interface SegmentInput {
  tableId: string;
  tableName: string;
  /** Needed only for discount rules scoped to a table type. */
  tableTypeId?: string | null;
  tableTypeName: string;
  ratePerHourPaise: number;
  startedAt: Date | string;
  endedAt: Date | string | null;
}

export interface ItemInput {
  productId: string | null;
  name: string;
  quantity: number;
  unitPricePaise: number;
  unitCostPaise?: number | null;
}

export interface AdjustmentInput {
  /** Signed. Negative = reduction. */
  amountPaise: number;
  reason: string;
}

export type DiscountType = "percent" | "flat" | "rate_override";
export type DiscountScope = "all" | "table_type" | "table";

/**
 * A time-and-table discount rule. Times are club-local "HH:MM". A window whose end is before
 * its start crosses midnight and belongs to the day it starts on. "00:00" to "24:00" is the whole
 * day. Days: 0 = Sunday … 6 = Saturday.
 */
export interface DiscountRule {
  id: string;
  name: string;
  type: DiscountType;
  /** percent: 20% = 2000. */
  percentBasisPoints: number | null;
  flatAmountPaise: number | null;
  overrideRatePerHourPaise: number | null;
  scope: DiscountScope;
  tableTypeId: string | null;
  tableId: string | null;
  daysOfWeek: number[];
  startTime: string;
  endTime: string;
  /** Inclusive club-local dates (YYYY-MM-DD), judged on the day the window starts. */
  validFrom: string | null;
  validTo: string | null;
  isActive: boolean;
  /** Breaks ties: the earlier rule wins. */
  createdAt: string;
}

/** Prepaid free minutes held by a member. tableTypeId null = any table. */
export interface FreeMinuteLot {
  id: string;
  tableTypeId: string | null;
  minutesRemaining: number;
  /** ISO time; null = never expires. A lot expired at `now` is not used. */
  expiresAt: string | null;
  /** Breaks ties after expiry: the older lot is used first. */
  createdAt: string;
}

export interface BillInput {
  /** The engine never reads a clock. Running segments are clipped to this time. */
  now: Date | string;
  segments: SegmentInput[];
  rounding: RoundingRule | null;
  items: ItemInput[];
  adjustment?: AdjustmentInput | null;
  /** Rules to consider (only the single best one applies). Omit or [] for none. */
  discounts?: DiscountRule[];
  /** Club time zone, used for discount windows. Defaults to Asia/Kolkata. */
  timeZone?: string;
  /** Member's free-minute lots, when staff chose to apply the membership. Omit for none. */
  freeMinuteLots?: FreeMinuteLot[];
}

export type LineType =
  | "table"
  | "free_minutes"
  | "discount"
  | "item"
  | "adjustment"
  /** Brings a total with paise up to the next whole rupee. Always last, never negative. */
  | "round_off";

export interface BillLine {
  lineType: LineType;
  description: string;
  quantity: number;
  unitAmountPaise: number;
  amountPaise: number;
  productId: string | null;
  unitCostPaise: number | null;
  meta: Record<string, unknown>;
}

export interface TimeSummary {
  actualSeconds: number;
  /** Whole minutes played. A trailing partial minute is not counted. */
  actualMinutes: number;
  /** After applying the step and mode. */
  roundedMinutes: number;
  /** After applying the minimum charge. */
  billedMinutes: number;
  minChargeApplied: boolean;
  stepMinutes: number;
  mode: RoundingMode;
  minChargeMinutes: number;
}

export interface BillResult {
  engineVersion: string;
  lines: BillLine[];
  time: TimeSummary | null;
  tableChargePaise: number;
  /** Zero or negative. */
  discountPaise: number;
  itemsTotalPaise: number;
  subtotalPaise: number;
  adjustmentPaise: number;
  totalPaise: number;
  /** Free minutes this bill takes, and from which lots (the service applies this plan). */
  freeMinutesUsed: number;
  freeMinutePlan: { lotId: string; minutes: number }[];
}

export type BillingErrorCode =
  | "INVALID_ROUNDING"
  | "INVALID_SEGMENT"
  | "INVALID_ITEM"
  | "INVALID_ADJUSTMENT"
  | "ADJUSTMENT_TOO_LARGE";

export class BillingError extends Error {
  constructor(
    public readonly code: BillingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "BillingError";
  }
}
