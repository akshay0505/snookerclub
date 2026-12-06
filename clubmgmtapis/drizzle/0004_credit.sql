CREATE TABLE "credit_ledger" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"customer_id" uuid NOT NULL,
	"entry_type" text NOT NULL,
	"delta_paise" integer NOT NULL,
	"bill_id" uuid,
	"method" text,
	"reference" text,
	"reason" text,
	"business_date" date NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_ledger_type_ck" CHECK ("credit_ledger"."entry_type" in ('opening', 'charge', 'payment', 'adjustment', 'writeoff', 'reversal')),
	CONSTRAINT "credit_ledger_sign_ck" CHECK (("credit_ledger"."entry_type" in ('opening', 'charge') and "credit_ledger"."delta_paise" > 0) or ("credit_ledger"."entry_type" in ('payment', 'writeoff', 'reversal') and "credit_ledger"."delta_paise" < 0) or ("credit_ledger"."entry_type" = 'adjustment' and "credit_ledger"."delta_paise" <> 0)),
	CONSTRAINT "credit_ledger_method_ck" CHECK ("credit_ledger"."method" is null or "credit_ledger"."method" in ('cash', 'upi'))
);
--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_method_ck";--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "credit_limit_paise" integer;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "is_active" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_ledger_customer_idx" ON "credit_ledger" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "credit_ledger_business_date_idx" ON "credit_ledger" USING btree ("business_date");--> statement-breakpoint
CREATE INDEX "credit_ledger_bill_idx" ON "credit_ledger" USING btree ("bill_id");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_limit_ck" CHECK ("customers"."credit_limit_paise" is null or "customers"."credit_limit_paise" >= 0);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_method_ck" CHECK ("payments"."method" in ('cash', 'upi', 'credit'));--> statement-breakpoint
CREATE VIEW "customer_balance" AS
  SELECT "customer_id", COALESCE(SUM("delta_paise"), 0)::integer AS "due_paise"
  FROM "credit_ledger"
  GROUP BY "customer_id";
