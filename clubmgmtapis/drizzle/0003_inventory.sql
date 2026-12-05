CREATE TABLE "stock_movements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity_delta" integer NOT NULL,
	"reason" text NOT NULL,
	"ref_type" text,
	"ref_id" text,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_nonzero_ck" CHECK ("stock_movements"."quantity_delta" <> 0),
	CONSTRAINT "stock_movements_reason_ck" CHECK ("stock_movements"."reason" in ('opening', 'purchase', 'sale', 'sale_reversal', 'adjustment'))
);
--> statement-breakpoint
CREATE TABLE "stock_purchases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"purchased_on" date NOT NULL,
	"boxes" integer NOT NULL,
	"units_per_box_at_purchase" integer NOT NULL,
	"cost_per_box_paise" integer NOT NULL,
	"total_units" integer NOT NULL,
	"supplier_note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_purchases_boxes_ck" CHECK ("stock_purchases"."boxes" > 0),
	CONSTRAINT "stock_purchases_units_ck" CHECK ("stock_purchases"."units_per_box_at_purchase" > 0 and "stock_purchases"."total_units" = "stock_purchases"."boxes" * "stock_purchases"."units_per_box_at_purchase"),
	CONSTRAINT "stock_purchases_cost_ck" CHECK ("stock_purchases"."cost_per_box_paise" >= 0)
);
--> statement-breakpoint
ALTER TABLE "club_settings" ADD COLUMN "allow_negative_stock" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "units_per_box" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "low_stock_level" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "track_stock" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_purchases" ADD CONSTRAINT "stock_purchases_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_purchases" ADD CONSTRAINT "stock_purchases_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "stock_movements_product_idx" ON "stock_movements" USING btree ("product_id","created_at");--> statement-breakpoint
CREATE INDEX "stock_movements_ref_idx" ON "stock_movements" USING btree ("ref_type","ref_id");--> statement-breakpoint
CREATE INDEX "stock_purchases_product_idx" ON "stock_purchases" USING btree ("product_id","purchased_on");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_units_per_box_ck" CHECK ("products"."units_per_box" > 0);--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_low_stock_ck" CHECK ("products"."low_stock_level" >= 0);--> statement-breakpoint
CREATE VIEW "product_stock" AS
  SELECT "product_id", COALESCE(SUM("quantity_delta"), 0)::integer AS "quantity"
  FROM "stock_movements"
  GROUP BY "product_id";
