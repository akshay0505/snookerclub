ALTER TABLE "discounts" DROP CONSTRAINT "discounts_times_ck";--> statement-breakpoint
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_times_ck" CHECK ("discounts"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "discounts"."end_time" ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$' and "discounts"."start_time" <> "discounts"."end_time");--> statement-breakpoint
UPDATE "discounts" SET "name" = upper("name"), "updated_at" = now() WHERE "name" <> upper("name");
