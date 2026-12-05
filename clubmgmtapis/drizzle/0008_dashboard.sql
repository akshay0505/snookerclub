CREATE TABLE "cash_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_date" date NOT NULL,
	"type" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_entries_type_ck" CHECK ("cash_entries"."type" in ('float', 'cash_out', 'cash_in')),
	CONSTRAINT "cash_entries_amount_ck" CHECK ("cash_entries"."amount_paise" > 0)
);
--> statement-breakpoint
CREATE TABLE "credit_followups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"note" text NOT NULL,
	"promised_on" date,
	"status" text DEFAULT 'open' NOT NULL,
	"created_by" uuid,
	"done_at" timestamp with time zone,
	"done_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_followups_status_ck" CHECK ("credit_followups"."status" in ('open', 'done'))
);
--> statement-breakpoint
CREATE TABLE "day_closings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"business_date" date NOT NULL,
	"opening_float_paise" integer NOT NULL,
	"expected_cash_paise" integer NOT NULL,
	"counted_cash_paise" integer NOT NULL,
	"difference_paise" integer NOT NULL,
	"expected_upi_paise" integer NOT NULL,
	"notes" text,
	"closed_by" uuid,
	"closed_at" timestamp with time zone NOT NULL,
	"reopened_at" timestamp with time zone,
	"reopened_by" uuid,
	"reopen_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "day_closings_counted_ck" CHECK ("day_closings"."counted_cash_paise" >= 0),
	CONSTRAINT "day_closings_difference_ck" CHECK ("day_closings"."difference_paise" = "day_closings"."counted_cash_paise" - "day_closings"."expected_cash_paise")
);
--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "opening_time" text;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "closing_time" text;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "credit_overdue_days" smallint DEFAULT 15 NOT NULL;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "credit_target_paise" integer;--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "insight_settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_followups" ADD CONSTRAINT "credit_followups_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_followups" ADD CONSTRAINT "credit_followups_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_followups" ADD CONSTRAINT "credit_followups_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_reopened_by_users_id_fk" FOREIGN KEY ("reopened_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "cash_entries_business_date_idx" ON "cash_entries" USING btree ("business_date");--> statement-breakpoint
CREATE INDEX "credit_followups_customer_idx" ON "credit_followups" USING btree ("customer_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "day_closings_business_date_uq" ON "day_closings" USING btree ("business_date");--> statement-breakpoint
CREATE INDEX "bill_lines_bill_type_idx" ON "bill_lines" USING btree ("bill_id","line_type");--> statement-breakpoint
CREATE INDEX "bills_business_date_status_idx" ON "bills" USING btree ("business_date","status");--> statement-breakpoint
CREATE INDEX "payments_received_at_idx" ON "payments" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "session_segments_time_idx" ON "session_segments" USING btree ("started_at","ended_at");--> statement-breakpoint
ALTER TABLE "club_settings" ADD CONSTRAINT "club_settings_overdue_ck" CHECK ("club_settings"."credit_overdue_days" between 1 and 365);--> statement-breakpoint
ALTER TABLE "club_settings" ADD CONSTRAINT "club_settings_target_ck" CHECK ("club_settings"."credit_target_paise" is null or "club_settings"."credit_target_paise" >= 0);--> statement-breakpoint
ALTER TABLE "club_settings" ADD CONSTRAINT "club_settings_hours_ck" CHECK (("club_settings"."opening_time" is null) = ("club_settings"."closing_time" is null) and ("club_settings"."opening_time" is null or ("club_settings"."opening_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "club_settings"."closing_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')));