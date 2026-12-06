CREATE TABLE "free_minute_lots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"plan_id" uuid,
	"bill_id" uuid,
	"table_type_id" uuid,
	"minutes_granted" integer NOT NULL,
	"minutes_remaining" integer NOT NULL,
	"expires_at" timestamp with time zone,
	"source" text NOT NULL,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_minute_lots_granted_ck" CHECK ("free_minute_lots"."minutes_granted" > 0),
	CONSTRAINT "free_minute_lots_remaining_ck" CHECK ("free_minute_lots"."minutes_remaining" between 0 and "free_minute_lots"."minutes_granted"),
	CONSTRAINT "free_minute_lots_source_ck" CHECK ("free_minute_lots"."source" in ('recharge', 'adjustment'))
);
--> statement-breakpoint
CREATE TABLE "free_minute_usages" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"lot_id" uuid NOT NULL,
	"bill_id" uuid,
	"kind" text NOT NULL,
	"minutes_used" integer NOT NULL,
	"reason" text,
	"restored_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "free_minute_usages_minutes_ck" CHECK ("free_minute_usages"."minutes_used" > 0),
	CONSTRAINT "free_minute_usages_kind_ck" CHECK ("free_minute_usages"."kind" in ('bill', 'adjustment', 'expiry', 'recharge_reversal'))
);
--> statement-breakpoint
CREATE TABLE "membership_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"price_paise" integer NOT NULL,
	"minutes" integer NOT NULL,
	"table_type_id" uuid,
	"validity_days" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_plans_price_ck" CHECK ("membership_plans"."price_paise" > 0),
	CONSTRAINT "membership_plans_minutes_ck" CHECK ("membership_plans"."minutes" > 0),
	CONSTRAINT "membership_plans_validity_ck" CHECK ("membership_plans"."validity_days" is null or "membership_plans"."validity_days" > 0)
);
--> statement-breakpoint
ALTER TABLE "bill_lines" DROP CONSTRAINT "bill_lines_type_ck";--> statement-breakpoint
ALTER TABLE "bills" DROP CONSTRAINT "bills_kind_ck";--> statement-breakpoint
ALTER TABLE "free_minute_lots" ADD CONSTRAINT "free_minute_lots_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_minute_lots" ADD CONSTRAINT "free_minute_lots_plan_id_membership_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "public"."membership_plans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_minute_lots" ADD CONSTRAINT "free_minute_lots_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_minute_lots" ADD CONSTRAINT "free_minute_lots_table_type_id_table_types_id_fk" FOREIGN KEY ("table_type_id") REFERENCES "public"."table_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_minute_lots" ADD CONSTRAINT "free_minute_lots_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_minute_usages" ADD CONSTRAINT "free_minute_usages_lot_id_free_minute_lots_id_fk" FOREIGN KEY ("lot_id") REFERENCES "public"."free_minute_lots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_minute_usages" ADD CONSTRAINT "free_minute_usages_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "free_minute_usages" ADD CONSTRAINT "free_minute_usages_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_table_type_id_table_types_id_fk" FOREIGN KEY ("table_type_id") REFERENCES "public"."table_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "membership_plans" ADD CONSTRAINT "membership_plans_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "free_minute_lots_customer_idx" ON "free_minute_lots" USING btree ("customer_id","expires_at");--> statement-breakpoint
CREATE INDEX "free_minute_usages_bill_idx" ON "free_minute_usages" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "free_minute_usages_lot_idx" ON "free_minute_usages" USING btree ("lot_id");--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_type_ck" CHECK ("bill_lines"."line_type" in ('table', 'free_minutes', 'discount', 'item', 'adjustment', 'recharge'));--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_kind_ck" CHECK ("bills"."kind" in ('session', 'counter', 'recharge'));