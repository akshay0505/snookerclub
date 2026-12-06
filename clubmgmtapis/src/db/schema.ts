import { sql } from "drizzle-orm";
import {
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgSequence,
  pgTable,
  pgView,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

export const ROLES = ["admin", "worker"] as const;
export type Role = (typeof ROLES)[number];

const tsz = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const timestamps = {
  createdAt: tsz("created_at").notNull().defaultNow(),
  updatedAt: tsz("updated_at").notNull().defaultNow(),
};

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    username: text("username").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").$type<Role>().notNull(),
    isActive: boolean("is_active").notNull().default(true),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    lastLoginAt: tsz("last_login_at"),
    createdBy: uuid("created_by").references((): AnyPgColumn => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("users_username_lower_uq").on(sql`lower(${t.username})`),
    check("users_role_ck", sql`${t.role} in ('admin', 'worker')`),
  ],
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    jti: uuid("jti").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    familyId: uuid("family_id").notNull(),
    issuedAt: tsz("issued_at").notNull().defaultNow(),
    expiresAt: tsz("expires_at").notNull(),
    usedAt: tsz("used_at"),
    revokedAt: tsz("revoked_at"),
    replacedBy: uuid("replaced_by"),
    userAgent: text("user_agent"),
    ip: text("ip"),
    ...timestamps,
  },
  (t) => [
    index("refresh_tokens_user_id_idx").on(t.userId),
    index("refresh_tokens_family_id_idx").on(t.familyId),
  ],
);

/** Single-row table. The row with id = 1 is created by the first migration. */
export const clubSettings = pgTable(
  "club_settings",
  {
    id: smallint("id").primaryKey().default(1),
    clubName: text("club_name").notNull().default("Snooker Club"),
    timezone: text("timezone").notNull().default("Asia/Kolkata"),
    businessDayCutoffHour: smallint("business_day_cutoff_hour").notNull().default(6),
    billPrefix: text("bill_prefix").notNull().default("SC"),
    /** When false, a sale that would take stock below zero is refused. */
    allowNegativeStock: boolean("allow_negative_stock").notNull().default(true),
    /** Opening hours for utilisation, "HH:MM" club time. Both null = open 24 hours. */
    openingTime: text("opening_time"),
    closingTime: text("closing_time"),
    /** Credit older than this many days counts as overdue. */
    creditOverdueDays: smallint("credit_overdue_days").notNull().default(15),
    /** Optional goal: keep total outstanding credit below this. */
    creditTargetPaise: integer("credit_target_paise"),
    /** Thresholds for the dashboard insight cards; missing keys use the defaults in code. */
    insightSettings: jsonb("insight_settings").notNull().default({}),
    updatedBy: uuid("updated_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    check("club_settings_single_row_ck", sql`${t.id} = 1`),
    check("club_settings_cutoff_ck", sql`${t.businessDayCutoffHour} between 0 and 23`),
    check("club_settings_overdue_ck", sql`${t.creditOverdueDays} between 1 and 365`),
    check(
      "club_settings_target_ck",
      sql`${t.creditTargetPaise} is null or ${t.creditTargetPaise} >= 0`,
    ),
    check(
      "club_settings_hours_ck",
      sql`(${t.openingTime} is null) = (${t.closingTime} is null) and (${t.openingTime} is null or (${t.openingTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.closingTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))`,
    ),
  ],
);

/** Append-only. Never updated or deleted. */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    at: tsz("at").notNull().defaultNow(),
    userId: uuid("user_id").references(() => users.id),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    action: text("action").notNull(),
    before: jsonb("before"),
    after: jsonb("after"),
    reason: text("reason"),
    requestId: text("request_id"),
  },
  (t) => [
    index("audit_logs_entity_idx").on(t.entityType, t.entityId),
    index("audit_logs_at_idx").on(t.at),
    index("audit_logs_user_id_idx").on(t.userId),
  ],
);

// ---------------------------------------------------------------- Phase 1: masters

export const ROUNDING_MODES = ["up", "nearest"] as const;
export type RoundingMode = (typeof ROUNDING_MODES)[number];
export const PRODUCT_CATEGORIES = ["cigarette", "cold_drink", "water", "other"] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

export const tableTypes = pgTable(
  "table_types",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    roundingStepMinutes: smallint("rounding_step_minutes").notNull().default(15),
    roundingMode: text("rounding_mode").$type<RoundingMode>().notNull().default("up"),
    minChargeMinutes: smallint("min_charge_minutes").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("table_types_name_lower_uq").on(sql`lower(${t.name})`),
    check("table_types_step_ck", sql`${t.roundingStepMinutes} in (1, 5, 10, 15, 30)`),
    check("table_types_mode_ck", sql`${t.roundingMode} in ('up', 'nearest')`),
    check("table_types_min_ck", sql`${t.minChargeMinutes} between 0 and 600`),
  ],
);

/** Rate history. The current rate is the newest row with effective_from <= now. */
export const tableTypeRates = pgTable(
  "table_type_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tableTypeId: uuid("table_type_id")
      .notNull()
      .references(() => tableTypes.id),
    ratePerHourPaise: integer("rate_per_hour_paise").notNull(),
    effectiveFrom: tsz("effective_from").notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("table_type_rates_lookup_idx").on(t.tableTypeId, t.effectiveFrom),
    check("table_type_rates_positive_ck", sql`${t.ratePerHourPaise} > 0`),
  ],
);

export const snookerTables = pgTable(
  "snooker_tables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    tableTypeId: uuid("table_type_id")
      .notNull()
      .references(() => tableTypes.id),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("snooker_tables_name_lower_uq").on(sql`lower(${t.name})`)],
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    category: text("category").$type<ProductCategory>().notNull(),
    unitLabel: text("unit_label").notNull().default("pc"),
    sellingPricePaise: integer("selling_price_paise").notNull(),
    costPricePaise: integer("cost_price_paise"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Bought in boxes of this many selling units. */
    unitsPerBox: integer("units_per_box").notNull().default(1),
    /** Low when stock is at or below this many units. */
    lowStockLevel: integer("low_stock_level").notNull().default(0),
    /** False for things that have no shelf stock (services, specials). */
    trackStock: boolean("track_stock").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("products_name_lower_uq").on(sql`lower(${t.name})`),
    check("products_units_per_box_ck", sql`${t.unitsPerBox} > 0`),
    check("products_low_stock_ck", sql`${t.lowStockLevel} >= 0`),
    check(
      "products_category_ck",
      sql`${t.category} in ('cigarette', 'cold_drink', 'water', 'other')`,
    ),
    check(
      "products_price_ck",
      sql`${t.sellingPricePaise} >= 0 and (${t.costPricePaise} is null or ${t.costPricePaise} >= 0)`,
    ),
  ],
);

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    phone: text("phone"),
    /** Null = no limit. */
    creditLimitPaise: integer("credit_limit_paise"),
    notes: text("notes"),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("customers_phone_uq")
      .on(t.phone)
      .where(sql`${t.phone} is not null`),
    check(
      "customers_credit_limit_ck",
      sql`${t.creditLimitPaise} is null or ${t.creditLimitPaise} >= 0`,
    ),
    index("customers_name_lower_idx").on(sql`lower(${t.name})`),
  ],
);

// ---------------------------------------------------------------- Phase 1: sessions

/**
 * 'reopened' = a closed bill was reversed by an admin; held for correction, not on the table board.
 * 'held' = players stopped for now and will pay later: the table is free, the time so far waits
 * unpaid, and the game can carry on at any free table.
 */
export const SESSION_STATUSES = ["open", "paused", "closed", "void", "reopened", "held"] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tableId: uuid("table_id")
      .notNull()
      .references(() => snookerTables.id),
    customerId: uuid("customer_id").references(() => customers.id),
    walkInName: text("walk_in_name"),
    status: text("status").$type<SessionStatus>().notNull().default("open"),
    startedAt: tsz("started_at").notNull(),
    endedAt: tsz("ended_at"),
    version: integer("version").notNull().default(1),
    voidReason: text("void_reason"),
    createdBy: uuid("created_by").references(() => users.id),
    closedBy: uuid("closed_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("sessions_one_live_per_table_uq")
      .on(t.tableId)
      .where(sql`${t.status} in ('open', 'paused')`),
    index("sessions_status_idx").on(t.status),
    check(
      "sessions_status_ck",
      sql`${t.status} in ('open', 'paused', 'closed', 'void', 'reopened', 'held')`,
    ),
  ],
);

export const sessionSegments = pgTable(
  "session_segments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id),
    tableId: uuid("table_id")
      .notNull()
      .references(() => snookerTables.id),
    tableTypeId: uuid("table_type_id")
      .notNull()
      .references(() => tableTypes.id),
    ratePerHourPaise: integer("rate_per_hour_paise").notNull(),
    startedAt: tsz("started_at").notNull(),
    endedAt: tsz("ended_at"),
    ...timestamps,
  },
  (t) => [
    index("session_segments_session_idx").on(t.sessionId),
    index("session_segments_time_idx").on(t.startedAt, t.endedAt),
    uniqueIndex("session_segments_one_running_uq")
      .on(t.sessionId)
      .where(sql`${t.endedAt} is null`),
    check("session_segments_order_ck", sql`${t.endedAt} is null or ${t.endedAt} >= ${t.startedAt}`),
  ],
);

export const sessionItems = pgTable(
  "session_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => sessions.id),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    productName: text("product_name").notNull(),
    quantity: integer("quantity").notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
    unitCostPaise: integer("unit_cost_paise"),
    addedBy: uuid("added_by").references(() => users.id),
    addedAt: tsz("added_at").notNull().defaultNow(),
    /** Set when the item was moved over from an open counter tab. */
    sourceCounterOrderId: uuid("source_counter_order_id").references(
      (): AnyPgColumn => counterOrders.id,
    ),
    ...timestamps,
  },
  (t) => [
    index("session_items_session_idx").on(t.sessionId),
    check("session_items_qty_ck", sql`${t.quantity} > 0`),
    check("session_items_price_ck", sql`${t.unitPricePaise} >= 0`),
  ],
);

// ---------------------------------------------------------------- Phase 1: bills and payments

export const billNumberSeq = pgSequence("bill_number_seq", { startWith: 1 });

export const bills = pgTable(
  "bills",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    billNumber: text("bill_number").notNull(),
    sessionId: uuid("session_id").references(() => sessions.id),
    customerId: uuid("customer_id").references(() => customers.id),
    customerName: text("customer_name"),
    kind: text("kind").$type<"session" | "counter" | "recharge">().notNull(),
    subtotalPaise: integer("subtotal_paise").notNull(),
    adjustmentPaise: integer("adjustment_paise").notNull().default(0),
    adjustmentReason: text("adjustment_reason"),
    totalPaise: integer("total_paise").notNull(),
    status: text("status").$type<"paid" | "reversed">().notNull().default("paid"),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    closedAt: tsz("closed_at").notNull(),
    closedBy: uuid("closed_by").references(() => users.id),
    engineVersion: text("engine_version").notNull(),
    counterOrderId: uuid("counter_order_id").references((): AnyPgColumn => counterOrders.id),
    reversedAt: tsz("reversed_at"),
    reversedBy: uuid("reversed_by").references(() => users.id),
    reverseReason: text("reverse_reason"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("bills_number_uq").on(t.billNumber),
    uniqueIndex("bills_one_paid_per_session_uq")
      .on(t.sessionId)
      .where(sql`${t.status} = 'paid' and ${t.sessionId} is not null`),
    index("bills_business_date_idx").on(t.businessDate),
    index("bills_business_date_status_idx").on(t.businessDate, t.status),
    index("bills_closed_at_idx").on(t.closedAt),
    check("bills_kind_ck", sql`${t.kind} in ('session', 'counter', 'recharge')`),
    check("bills_status_ck", sql`${t.status} in ('paid', 'reversed')`),
    check(
      "bills_totals_ck",
      sql`${t.totalPaise} >= 0 and ${t.totalPaise} = ${t.subtotalPaise} + ${t.adjustmentPaise}`,
    ),
  ],
);

export const BILL_LINE_TYPES = [
  "table",
  "free_minutes",
  "discount",
  "item",
  "adjustment",
  "recharge",
  "round_off",
] as const;

export const billLines = pgTable(
  "bill_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id),
    lineNo: integer("line_no").notNull(),
    lineType: text("line_type").$type<(typeof BILL_LINE_TYPES)[number]>().notNull(),
    description: text("description").notNull(),
    quantity: integer("quantity").notNull(),
    unitAmountPaise: integer("unit_amount_paise").notNull(),
    amountPaise: integer("amount_paise").notNull(),
    productId: uuid("product_id").references(() => products.id),
    unitCostPaise: integer("unit_cost_paise"),
    meta: jsonb("meta").notNull().default({}),
    ...timestamps,
  },
  (t) => [
    index("bill_lines_bill_idx").on(t.billId),
    index("bill_lines_bill_type_idx").on(t.billId, t.lineType),
    check(
      "bill_lines_type_ck",
      sql`${t.lineType} in ('table', 'free_minutes', 'discount', 'item', 'adjustment', 'recharge', 'round_off')`,
    ),
    check("bill_lines_qty_ck", sql`${t.quantity} > 0`),
  ],
);

// ---------------------------------------------------------------- Open counter tabs

/**
 * A counter sale kept open for a customer who pays later.
 * open → paid (bill created) | transferred (items moved to a table session) | void.
 */
export const COUNTER_ORDER_STATUSES = ["open", "paid", "transferred", "void"] as const;
export type CounterOrderStatus = (typeof COUNTER_ORDER_STATUSES)[number];

export const counterOrders = pgTable(
  "counter_orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id").references(() => customers.id),
    customerName: text("customer_name").notNull(),
    status: text("status").$type<CounterOrderStatus>().notNull().default("open"),
    version: integer("version").notNull().default(1),
    billId: uuid("bill_id").references((): AnyPgColumn => bills.id),
    transferredSessionId: uuid("transferred_session_id").references(() => sessions.id),
    voidReason: text("void_reason"),
    createdBy: uuid("created_by").references(() => users.id),
    closedBy: uuid("closed_by").references(() => users.id),
    closedAt: tsz("closed_at"),
    ...timestamps,
  },
  (t) => [
    index("counter_orders_status_idx").on(t.status),
    check("counter_orders_status_ck", sql`${t.status} in ('open', 'paid', 'transferred', 'void')`),
  ],
);

export const counterOrderItems = pgTable(
  "counter_order_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => counterOrders.id),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    productName: text("product_name").notNull(),
    quantity: integer("quantity").notNull(),
    unitPricePaise: integer("unit_price_paise").notNull(),
    unitCostPaise: integer("unit_cost_paise"),
    addedBy: uuid("added_by").references(() => users.id),
    addedAt: tsz("added_at").notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [
    index("counter_order_items_order_idx").on(t.orderId),
    check("counter_order_items_qty_ck", sql`${t.quantity} > 0`),
    check("counter_order_items_price_ck", sql`${t.unitPricePaise} >= 0`),
  ],
);

// ---------------------------------------------------------------- Phase 2: inventory

export const stockPurchases = pgTable(
  "stock_purchases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    purchasedOn: date("purchased_on", { mode: "string" }).notNull(),
    boxes: integer("boxes").notNull(),
    unitsPerBoxAtPurchase: integer("units_per_box_at_purchase").notNull(),
    costPerBoxPaise: integer("cost_per_box_paise").notNull(),
    totalUnits: integer("total_units").notNull(),
    supplierNote: text("supplier_note"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("stock_purchases_product_idx").on(t.productId, t.purchasedOn),
    check("stock_purchases_boxes_ck", sql`${t.boxes} > 0`),
    check(
      "stock_purchases_units_ck",
      sql`${t.unitsPerBoxAtPurchase} > 0 and ${t.totalUnits} = ${t.boxes} * ${t.unitsPerBoxAtPurchase}`,
    ),
    check("stock_purchases_cost_ck", sql`${t.costPerBoxPaise} >= 0`),
  ],
);

export const STOCK_REASONS = [
  "opening",
  "purchase",
  "sale",
  "sale_reversal",
  "adjustment",
] as const;
export type StockReason = (typeof STOCK_REASONS)[number];
export const STOCK_REF_TYPES = [
  "session_item",
  "tab_item",
  "bill",
  "purchase",
  "adjustment",
  "opening",
] as const;
export type StockRefType = (typeof STOCK_REF_TYPES)[number];

/** Append-only. Current stock = sum(quantity_delta) per product (see the product_stock view). */
export const stockMovements = pgTable(
  "stock_movements",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id),
    quantityDelta: integer("quantity_delta").notNull(),
    reason: text("reason").$type<StockReason>().notNull(),
    refType: text("ref_type").$type<StockRefType>(),
    refId: text("ref_id"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("stock_movements_product_idx").on(t.productId, t.createdAt),
    index("stock_movements_ref_idx").on(t.refType, t.refId),
    check("stock_movements_nonzero_ck", sql`${t.quantityDelta} <> 0`),
    check(
      "stock_movements_reason_ck",
      sql`${t.reason} in ('opening', 'purchase', 'sale', 'sale_reversal', 'adjustment')`,
    ),
  ],
);

/** Created by migration 0003 as a plain view: product_id, quantity. */
export const productStock = pgView("product_stock", {
  productId: uuid("product_id").notNull(),
  quantity: integer("quantity").notNull(),
}).existing();

// ---------------------------------------------------------------- Phase 4: discounts

export const DISCOUNT_TYPES = ["percent", "flat", "rate_override"] as const;
export const DISCOUNT_SCOPES = ["all", "table_type", "table"] as const;

/**
 * Time-and-table discount rules. Edited in place (every edit is audit-logged); closed bills keep
 * a full snapshot of the rule they used in the discount line's meta, so edits never change them.
 */
export const discounts = pgTable(
  "discounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    type: text("type").$type<(typeof DISCOUNT_TYPES)[number]>().notNull(),
    /** percent only: 20% = 2000. */
    percentBasisPoints: integer("percent_basis_points"),
    flatAmountPaise: integer("flat_amount_paise"),
    overrideRatePerHourPaise: integer("override_rate_per_hour_paise"),
    scope: text("scope").$type<(typeof DISCOUNT_SCOPES)[number]>().notNull(),
    tableTypeId: uuid("table_type_id").references(() => tableTypes.id),
    tableId: uuid("table_id").references(() => snookerTables.id),
    /** 0 = Sunday … 6 = Saturday. */
    daysOfWeek: smallint("days_of_week").array().notNull(),
    /** Club-local "HH:MM". End before start = crosses midnight. */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    validFrom: date("valid_from", { mode: "string" }),
    validTo: date("valid_to", { mode: "string" }),
    isActive: boolean("is_active").notNull().default(true),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    check("discounts_type_ck", sql`${t.type} in ('percent', 'flat', 'rate_override')`),
    check(
      "discounts_value_ck",
      sql`(${t.type} = 'percent' and ${t.percentBasisPoints} between 100 and 10000) or (${t.type} = 'flat' and ${t.flatAmountPaise} > 0) or (${t.type} = 'rate_override' and ${t.overrideRatePerHourPaise} > 0)`,
    ),
    check(
      "discounts_scope_ck",
      sql`(${t.scope} = 'all' and ${t.tableTypeId} is null and ${t.tableId} is null) or (${t.scope} = 'table_type' and ${t.tableTypeId} is not null and ${t.tableId} is null) or (${t.scope} = 'table' and ${t.tableId} is not null and ${t.tableTypeId} is null)`,
    ),
    check(
      "discounts_times_ck",
      sql`${t.startTime} ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and ${t.endTime} ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' and ${t.startTime} <> ${t.endTime}`,
    ),
    check(
      "discounts_days_ck",
      sql`cardinality(${t.daysOfWeek}) between 1 and 7 and ${t.daysOfWeek} <@ array[0,1,2,3,4,5,6]::smallint[]`,
    ),
    check(
      "discounts_dates_ck",
      sql`${t.validFrom} is null or ${t.validTo} is null or ${t.validFrom} <= ${t.validTo}`,
    ),
  ],
);

export type Discount = typeof discounts.$inferSelect;

// ---------------------------------------------------------------- Phase 5: membership (prepaid minutes)

/** What a customer can buy: a number of minutes to play, for a price, on a table type, for some days. */
export const membershipPlans = pgTable(
  "membership_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    pricePaise: integer("price_paise").notNull(),
    minutes: integer("minutes").notNull(),
    /** Null = the minutes can be used on any table. */
    tableTypeId: uuid("table_type_id").references(() => tableTypes.id),
    /** Days the minutes last; null = no expiry. */
    validityDays: integer("validity_days"),
    isActive: boolean("is_active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    check("membership_plans_price_ck", sql`${t.pricePaise} > 0`),
    check("membership_plans_minutes_ck", sql`${t.minutes} > 0`),
    check("membership_plans_validity_ck", sql`${t.validityDays} is null or ${t.validityDays} > 0`),
  ],
);

/** A grant of free minutes. Its terms are a copy taken at grant time; later plan edits never change it. */
export const freeMinuteLots = pgTable(
  "free_minute_lots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    planId: uuid("plan_id").references(() => membershipPlans.id),
    /** The membership (recharge) bill that sold it, if any. */
    billId: uuid("bill_id").references((): AnyPgColumn => bills.id),
    tableTypeId: uuid("table_type_id").references(() => tableTypes.id),
    minutesGranted: integer("minutes_granted").notNull(),
    /** = granted − active usages. Kept in step with free_minute_usages under the customer lock. */
    minutesRemaining: integer("minutes_remaining").notNull(),
    expiresAt: tsz("expires_at"),
    source: text("source").$type<"recharge" | "adjustment">().notNull(),
    reason: text("reason"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("free_minute_lots_customer_idx").on(t.customerId, t.expiresAt),
    check("free_minute_lots_granted_ck", sql`${t.minutesGranted} > 0`),
    check(
      "free_minute_lots_remaining_ck",
      sql`${t.minutesRemaining} between 0 and ${t.minutesGranted}`,
    ),
    check("free_minute_lots_source_ck", sql`${t.source} in ('recharge', 'adjustment')`),
  ],
);

export const MINUTE_USAGE_KINDS = ["bill", "adjustment", "expiry", "recharge_reversal"] as const;
export type MinuteUsageKind = (typeof MINUTE_USAGE_KINDS)[number];

/** Minutes taken from a lot. A bill usage restored on reopen keeps its row, with restored_at set. */
export const freeMinuteUsages = pgTable(
  "free_minute_usages",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    lotId: uuid("lot_id")
      .notNull()
      .references(() => freeMinuteLots.id),
    billId: uuid("bill_id").references((): AnyPgColumn => bills.id),
    kind: text("kind").$type<MinuteUsageKind>().notNull(),
    minutesUsed: integer("minutes_used").notNull(),
    reason: text("reason"),
    restoredAt: tsz("restored_at"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("free_minute_usages_bill_idx").on(t.billId),
    index("free_minute_usages_lot_idx").on(t.lotId),
    check("free_minute_usages_minutes_ck", sql`${t.minutesUsed} > 0`),
    check(
      "free_minute_usages_kind_ck",
      sql`${t.kind} in ('bill', 'adjustment', 'expiry', 'recharge_reversal')`,
    ),
  ],
);

export type MembershipPlan = typeof membershipPlans.$inferSelect;
export type FreeMinuteLotRow = typeof freeMinuteLots.$inferSelect;

// ---------------------------------------------------------------- Phase 3: credit (pay later)

export const CREDIT_ENTRY_TYPES = [
  "opening",
  "charge",
  "payment",
  "adjustment",
  "writeoff",
  "reversal",
] as const;
export type CreditEntryType = (typeof CREDIT_ENTRY_TYPES)[number];

/**
 * Append-only. `delta_paise` is the signed effect on the amount the customer owes:
 * opening and charge raise it; payment, write-off and reversal lower it; an adjustment
 * can go either way. Amount due = sum(delta_paise) (see the customer_balance view).
 */
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    entryType: text("entry_type").$type<CreditEntryType>().notNull(),
    deltaPaise: integer("delta_paise").notNull(),
    billId: uuid("bill_id").references((): AnyPgColumn => bills.id),
    /** cash or upi, for settlements. */
    method: text("method").$type<"cash" | "upi">(),
    reference: text("reference"),
    reason: text("reason"),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("credit_ledger_customer_idx").on(t.customerId, t.createdAt),
    index("credit_ledger_business_date_idx").on(t.businessDate),
    index("credit_ledger_bill_idx").on(t.billId),
    check(
      "credit_ledger_type_ck",
      sql`${t.entryType} in ('opening', 'charge', 'payment', 'adjustment', 'writeoff', 'reversal')`,
    ),
    check(
      "credit_ledger_sign_ck",
      sql`(${t.entryType} in ('opening', 'charge') and ${t.deltaPaise} > 0) or (${t.entryType} in ('payment', 'writeoff', 'reversal') and ${t.deltaPaise} < 0) or (${t.entryType} = 'adjustment' and ${t.deltaPaise} <> 0)`,
    ),
    check("credit_ledger_method_ck", sql`${t.method} is null or ${t.method} in ('cash', 'upi')`),
  ],
);

/** Created by migration 0004 as a plain view: customer_id, due_paise. */
export const customerBalance = pgView("customer_balance", {
  customerId: uuid("customer_id").notNull(),
  duePaise: integer("due_paise").notNull(),
}).existing();

export const PAYMENT_METHODS = ["cash", "upi", "credit"] as const;
export const SETTLEMENT_METHODS = ["cash", "upi"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    billId: uuid("bill_id")
      .notNull()
      .references(() => bills.id),
    method: text("method").$type<PaymentMethod>().notNull(),
    amountPaise: integer("amount_paise").notNull(),
    reference: text("reference"),
    receivedBy: uuid("received_by").references(() => users.id),
    receivedAt: tsz("received_at").notNull().defaultNow(),
    reversedAt: tsz("reversed_at"),
    reversedBy: uuid("reversed_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("payments_bill_idx").on(t.billId),
    index("payments_received_at_idx").on(t.receivedAt),
    check("payments_positive_ck", sql`${t.amountPaise} > 0`),
    check("payments_method_ck", sql`${t.method} in ('cash', 'upi', 'credit')`),
  ],
);

export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id),
    key: text("key").notNull(),
    endpoint: text("endpoint").notNull(),
    requestHash: text("request_hash").notNull(),
    responseStatus: integer("response_status"),
    responseBody: jsonb("response_body"),
    createdAt: tsz("created_at").notNull().defaultNow(),
    updatedAt: tsz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.key] }),
    index("idempotency_keys_created_idx").on(t.createdAt),
  ],
);

export type User = typeof users.$inferSelect;
export type RefreshTokenRow = typeof refreshTokens.$inferSelect;
export type ClubSettings = typeof clubSettings.$inferSelect;
export type AuditLog = typeof auditLogs.$inferSelect;
export type TableType = typeof tableTypes.$inferSelect;
export type TableTypeRate = typeof tableTypeRates.$inferSelect;
export type SnookerTable = typeof snookerTables.$inferSelect;
export type Product = typeof products.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type SessionSegment = typeof sessionSegments.$inferSelect;
export type SessionItem = typeof sessionItems.$inferSelect;
export type Bill = typeof bills.$inferSelect;
export type BillLineRow = typeof billLines.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type CounterOrder = typeof counterOrders.$inferSelect;
export type CounterOrderItem = typeof counterOrderItems.$inferSelect;
export type StockPurchase = typeof stockPurchases.$inferSelect;
export type StockMovement = typeof stockMovements.$inferSelect;
export type CreditEntry = typeof creditLedger.$inferSelect;

// ---------------------------------------------------------------- Phase 6: credit recovery and day-end

/** A note against a customer who owes money ("will pay Friday"), with an optional promised date. */
export const creditFollowups = pgTable(
  "credit_followups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    note: text("note").notNull(),
    promisedOn: date("promised_on", { mode: "string" }),
    status: text("status").$type<"open" | "done">().notNull().default("open"),
    createdBy: uuid("created_by").references(() => users.id),
    doneAt: tsz("done_at"),
    doneBy: uuid("done_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("credit_followups_customer_idx").on(t.customerId, t.status),
    check("credit_followups_status_ck", sql`${t.status} in ('open', 'done')`),
  ],
);

export const CASH_ENTRY_TYPES = ["float", "cash_out", "cash_in"] as const;
export type CashEntryType = (typeof CASH_ENTRY_TYPES)[number];

/** Money put in or taken out of the till that is not a bill or a settlement. Append-only. */
export const cashEntries = pgTable(
  "cash_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    type: text("type").$type<CashEntryType>().notNull(),
    amountPaise: integer("amount_paise").notNull(),
    reason: text("reason"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("cash_entries_business_date_idx").on(t.businessDate),
    check("cash_entries_type_ck", sql`${t.type} in ('float', 'cash_out', 'cash_in')`),
    check("cash_entries_amount_ck", sql`${t.amountPaise} > 0`),
  ],
);

/** Counted cash for a business day against what the system expected. One row per day. */
export const dayClosings = pgTable(
  "day_closings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessDate: date("business_date", { mode: "string" }).notNull(),
    openingFloatPaise: integer("opening_float_paise").notNull(),
    expectedCashPaise: integer("expected_cash_paise").notNull(),
    countedCashPaise: integer("counted_cash_paise").notNull(),
    differencePaise: integer("difference_paise").notNull(),
    expectedUpiPaise: integer("expected_upi_paise").notNull(),
    notes: text("notes"),
    closedBy: uuid("closed_by").references(() => users.id),
    closedAt: tsz("closed_at").notNull(),
    reopenedAt: tsz("reopened_at"),
    reopenedBy: uuid("reopened_by").references(() => users.id),
    reopenReason: text("reopen_reason"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("day_closings_business_date_uq").on(t.businessDate),
    check("day_closings_counted_ck", sql`${t.countedCashPaise} >= 0`),
    check(
      "day_closings_difference_ck",
      sql`${t.differencePaise} = ${t.countedCashPaise} - ${t.expectedCashPaise}`,
    ),
  ],
);

export type CreditFollowup = typeof creditFollowups.$inferSelect;
export type DayClosing = typeof dayClosings.$inferSelect;
