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

export interface BillInput {
  /** The engine never reads a clock. Running segments are clipped to this time. */
  now: Date | string;
  segments: SegmentInput[];
  rounding: RoundingRule | null;
  items: ItemInput[];
  adjustment?: AdjustmentInput | null;
}

export type LineType = "table" | "item" | "adjustment";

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
  itemsTotalPaise: number;
  subtotalPaise: number;
  adjustmentPaise: number;
  totalPaise: number;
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
