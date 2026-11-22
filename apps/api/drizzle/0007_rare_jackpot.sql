CREATE TABLE "menu_availability" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	"change_seq" bigint NOT NULL,
	"branch_id" uuid NOT NULL,
	"item_id" uuid,
	"category_id" uuid,
	"is_available" boolean NOT NULL,
	CONSTRAINT "menu_availability_target_check" CHECK (num_nonnulls("menu_availability"."item_id", "menu_availability"."category_id") = 1)
);
--> statement-breakpoint
ALTER TABLE "menu_availability" ADD CONSTRAINT "menu_availability_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_availability" ADD CONSTRAINT "menu_availability_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_availability" ADD CONSTRAINT "menu_availability_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "menu_availability" ADD CONSTRAINT "menu_availability_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_availability_item_uq" ON "menu_availability" USING btree ("tenant_id","branch_id","item_id") WHERE "menu_availability"."item_id" IS NOT NULL AND "menu_availability"."deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "menu_availability_category_uq" ON "menu_availability" USING btree ("tenant_id","branch_id","category_id") WHERE "menu_availability"."category_id" IS NOT NULL AND "menu_availability"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "menu_availability_tenant_branch_idx" ON "menu_availability" USING btree ("tenant_id","branch_id");--> statement-breakpoint
CREATE INDEX "menu_availability_tenant_change_seq_idx" ON "menu_availability" USING btree ("tenant_id","change_seq");