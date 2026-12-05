export type Role = "admin" | "worker";

export interface Me {
  id: string;
  name: string;
  username: string;
  role: Role;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
}

export interface User {
  id: string;
  name: string;
  username: string;
  role: Role;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ClubSettings {
  clubName: string;
  timezone: string;
  businessDayCutoffHour: number;
  billPrefix: string;
  allowNegativeStock: boolean;
  updatedAt: string;
}

export interface AuditEntry {
  id: number;
  at: string;
  userId: string | null;
  userName: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  before: unknown;
  after: unknown;
  reason: string | null;
  requestId: string | null;
}

// ---------------------------------------------------------------- Phase 1

export type RoundingMode = "up" | "nearest";
export interface Rounding {
  stepMinutes: number;
  mode: RoundingMode;
  minChargeMinutes: number;
}

export interface TableType {
  id: string;
  name: string;
  roundingStepMinutes: number;
  roundingMode: RoundingMode;
  minChargeMinutes: number;
  isActive: boolean;
  currentRatePaise: number | null;
  nextRate: { ratePerHourPaise: number; effectiveFrom: string } | null;
  rateHistory: { id: string; ratePerHourPaise: number; effectiveFrom: string; createdAt: string }[];
}

export interface SnookerTable {
  id: string;
  name: string;
  tableTypeId: string;
  tableTypeName: string;
  isActive: boolean;
  sortOrder: number;
}

export type ProductCategory = "cigarette" | "cold_drink" | "water" | "other";
export interface Product {
  id: string;
  name: string;
  category: ProductCategory;
  unitLabel: string;
  sellingPricePaise: number;
  costPricePaise?: number | null;
  isActive: boolean;
  sortOrder: number;
  trackStock: boolean;
  /** Units on the shelf; null when stock is not tracked. Can be negative. */
  availableQuantity: number | null;
  stockStatus: StockStatus;
  /** Admin only. */
  unitsPerBox?: number;
  lowStockLevel?: number;
}

export type StockStatus = "ok" | "low" | "out" | "untracked";

export interface InventoryItem {
  id: string;
  name: string;
  category: ProductCategory;
  unitLabel: string;
  isActive: boolean;
  trackStock: boolean;
  unitsPerBox: number;
  lowStockLevel: number;
  costPricePaise: number | null;
  sellingPricePaise: number;
  quantity: number;
  status: StockStatus;
  lastPurchase: {
    purchasedOn: string;
    boxes: number;
    totalUnits: number;
    costPerBoxPaise: number;
  } | null;
}

export interface StockMovement {
  id: number;
  quantityDelta: number;
  reason: "opening" | "purchase" | "sale" | "sale_reversal" | "adjustment";
  refType: string | null;
  refId: string | null;
  note: string | null;
  balanceAfter: number;
  createdAt: string;
  createdByName: string | null;
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  notes?: string | null;
  /** Null = no limit. */
  creditLimitPaise?: number | null;
  isActive?: boolean;
  /** What the customer owes the club. */
  duePaise?: number;
  createdAt?: string;
}

/** A saved customer's position, for offering credit in the pay step. */
export interface CreditInfo {
  customerId: string;
  customerName: string;
  duePaise: number;
  limitPaise: number | null;
}

export type CreditEntryType =
  "opening" | "charge" | "payment" | "adjustment" | "writeoff" | "reversal";

export interface CreditEntry {
  id: number;
  entryType: CreditEntryType;
  deltaPaise: number;
  amountPaise: number;
  balanceAfterPaise: number;
  billId: string | null;
  billNumber: string | null;
  method: "cash" | "upi" | null;
  reference: string | null;
  reason: string | null;
  businessDate: string;
  createdAt: string;
  createdByName: string | null;
}

export interface CreditSummary {
  totalDuePaise: number;
  customersWithDues: number;
  topDebtors: { id: string; name: string; phone: string | null; duePaise: number }[];
}

export interface Segment {
  id: string;
  tableId: string;
  tableName: string;
  tableTypeName: string;
  ratePerHourPaise: number;
  startedAt: string;
  endedAt: string | null;
}

export type SessionStatus = "open" | "paused" | "closed" | "void" | "reopened";

export interface BillLine {
  id?: string;
  lineType: "table" | "item" | "adjustment";
  description: string;
  quantity: number;
  unitAmountPaise: number;
  amountPaise: number;
  productId: string | null;
  unitCostPaise?: number | null;
  meta: Record<string, unknown>;
}

export interface BillEstimate {
  engineVersion: string;
  lines: BillLine[];
  time: {
    actualSeconds: number;
    actualMinutes: number;
    roundedMinutes: number;
    billedMinutes: number;
    minChargeApplied: boolean;
    stepMinutes: number;
    mode: RoundingMode;
    minChargeMinutes: number;
  } | null;
  tableChargePaise: number;
  itemsTotalPaise: number;
  subtotalPaise: number;
  adjustmentPaise: number;
  totalPaise: number;
}

export interface SessionItem {
  id: string;
  productId: string;
  productName: string;
  quantity: number;
  unitPricePaise: number;
  amountPaise: number;
  addedAt: string;
  addedByName: string | null;
  /** Moved over from an open counter tab. */
  fromCounterTab?: boolean;
}

export interface SessionDetail {
  id: string;
  status: SessionStatus;
  version: number;
  tableId: string;
  tableName: string | null;
  customer: Customer | null;
  customerName: string;
  walkInName: string | null;
  startedAt: string;
  endedAt: string | null;
  voidReason: string | null;
  rounding: Rounding | null;
  segments: Segment[];
  items: SessionItem[];
  estimate: BillEstimate | null;
}

export interface BoardTable {
  id: string;
  name: string;
  tableTypeId: string;
  tableTypeName: string;
  ratePerHourPaise: number | null;
  rounding: Rounding | null;
  session: {
    id: string;
    status: SessionStatus;
    version: number;
    customerName: string;
    startedAt: string;
    segments: Segment[];
    rounding: Rounding | null;
    itemCount: number;
    itemsTotalPaise: number;
    tableChargePaise: number;
    billedMinutes: number;
    actualSeconds: number;
    totalPaise: number;
  } | null;
}

export type PaymentMethod = "cash" | "upi" | "credit";
export interface PaymentInput {
  method: PaymentMethod;
  amountPaise: number;
  reference?: string | null;
}

export interface Bill {
  id: string;
  billNumber: string;
  kind: "session" | "counter";
  status: "paid" | "reversed";
  sessionId: string | null;
  customerId: string | null;
  customerName: string | null;
  subtotalPaise: number;
  adjustmentPaise: number;
  adjustmentReason: string | null;
  totalPaise: number;
  businessDate: string;
  closedAt: string;
  closedByName: string | null;
  engineVersion: string;
  reversedAt: string | null;
  reversedByName: string | null;
  reverseReason: string | null;
  lines: BillLine[];
  payments: {
    id: string;
    method: PaymentMethod;
    amountPaise: number;
    reference: string | null;
    receivedAt: string;
    receivedByName: string | null;
    reversedAt: string | null;
  }[];
}

export interface BillListItem {
  id: string;
  billNumber: string;
  kind: "session" | "counter";
  status: "paid" | "reversed";
  customerName: string | null;
  tableName: string | null;
  totalPaise: number;
  closedAt: string;
  closedByName: string | null;
  paymentMethods: PaymentMethod[];
}

export interface BillList {
  businessDate: string;
  isToday: boolean;
  summary: {
    billCount: number;
    reversedCount: number;
    totalPaise: number;
    cashPaise: number;
    upiPaise: number;
    creditPaise: number;
  };
  items: BillListItem[];
}

// ---------------------------------------------------------------- Open counter tabs

export interface CounterTab {
  id: string;
  status: "open" | "paid" | "transferred" | "void";
  version: number;
  customerId: string | null;
  customerName: string;
  billId: string | null;
  transferredSessionId: string | null;
  voidReason: string | null;
  createdAt: string;
  createdByName: string | null;
  closedAt: string | null;
  items: SessionItem[];
  itemCount: number;
  totalPaise: number;
}
