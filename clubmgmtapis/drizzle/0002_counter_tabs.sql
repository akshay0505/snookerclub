CREATE TABLE "counter_order_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"product_name" text NOT NULL,
	"quantity" integer NOT NULL,
	"unit_price_paise" integer NOT NULL,
	"unit_cost_paise" integer,
	"added_by" uuid,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counter_order_items_qty_ck" CHECK ("counter_order_items"."quantity" > 0),
	CONSTRAINT "counter_order_items_price_ck" CHECK ("counter_order_items"."unit_price_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "counter_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"customer_name" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"bill_id" uuid,
	"transferred_session_id" uuid,
	"void_reason" text,
	"created_by" uuid,
	"closed_by" uuid,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "counter_orders_status_ck" CHECK ("counter_orders"."status" in ('open', 'paid', 'transferred', 'void'))
);
--> statement-breakpoint
ALTER TABLE "bills" ADD COLUMN "counter_order_id" uuid;--> statement-breakpoint
ALTER TABLE "session_items" ADD COLUMN "source_counter_order_id" uuid;--> statement-breakpoint
ALTER TABLE "counter_order_items" ADD CONSTRAINT "counter_order_items_order_id_counter_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."counter_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_order_items" ADD CONSTRAINT "counter_order_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_order_items" ADD CONSTRAINT "counter_order_items_added_by_users_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_orders" ADD CONSTRAINT "counter_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_orders" ADD CONSTRAINT "counter_orders_bill_id_bills_id_fk" FOREIGN KEY ("bill_id") REFERENCES "public"."bills"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_orders" ADD CONSTRAINT "counter_orders_transferred_session_id_sessions_id_fk" FOREIGN KEY ("transferred_session_id") REFERENCES "public"."sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_orders" ADD CONSTRAINT "counter_orders_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "counter_orders" ADD CONSTRAINT "counter_orders_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "counter_order_items_order_idx" ON "counter_order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "counter_orders_status_idx" ON "counter_orders" USING btree ("status");--> statement-breakpoint
ALTER TABLE "bills" ADD CONSTRAINT "bills_counter_order_id_counter_orders_id_fk" FOREIGN KEY ("counter_order_id") REFERENCES "public"."counter_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session_items" ADD CONSTRAINT "session_items_source_counter_order_id_counter_orders_id_fk" FOREIGN KEY ("source_counter_order_id") REFERENCES "public"."counter_orders"("id") ON DELETE no action ON UPDATE no action;