CREATE TABLE "discounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" text NOT NULL,
	"percent_basis_points" integer,
	"flat_amount_paise" integer,
	"override_rate_per_hour_paise" integer,
	"scope" text NOT NULL,
	"table_type_id" uuid,
	"table_id" uuid,
	"days_of_week" smallint[] NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"valid_from" date,
	"valid_to" date,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discounts_type_ck" CHECK ("discounts"."type" in ('percent', 'flat', 'rate_override')),
	CONSTRAINT "discounts_value_ck" CHECK (("discounts"."type" = 'percent' and "discounts"."percent_basis_points" between 100 and 10000) or ("discounts"."type" = 'flat' and "discounts"."flat_amount_paise" > 0) or ("discounts"."type" = 'rate_override' and "discounts"."override_rate_per_hour_paise" > 0)),
	CONSTRAINT "discounts_scope_ck" CHECK (("discounts"."scope" = 'all' and "discounts"."table_type_id" is null and "discounts"."table_id" is null) or ("discounts"."scope" = 'table_type' and "discounts"."table_type_id" is not null and "discounts"."table_id" is null) or ("discounts"."scope" = 'table' and "discounts"."table_id" is not null and "discounts"."table_type_id" is null)),
	CONSTRAINT "discounts_times_ck" CHECK ("discounts"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "discounts"."end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "discounts"."start_time" <> "discounts"."end_time"),
	CONSTRAINT "discounts_days_ck" CHECK (cardinality("discounts"."days_of_week") between 1 and 7 and "discounts"."days_of_week" <@ array[0,1,2,3,4,5,6]::smallint[]),
	CONSTRAINT "discounts_dates_ck" CHECK ("discounts"."valid_from" is null or "discounts"."valid_to" is null or "discounts"."valid_from" <= "discounts"."valid_to")
);
--> statement-breakpoint
ALTER TABLE "bill_lines" DROP CONSTRAINT "bill_lines_type_ck";--> statement-breakpoint
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_table_type_id_table_types_id_fk" FOREIGN KEY ("table_type_id") REFERENCES "public"."table_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_table_id_snooker_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."snooker_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bill_lines" ADD CONSTRAINT "bill_lines_type_ck" CHECK ("bill_lines"."line_type" in ('table', 'discount', 'item', 'adjustment'));