ALTER TABLE "devices" ADD COLUMN "pending_ops" integer;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "pending_reported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "approved_by" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "cancel_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cancel_approved_by_users_id_fk" FOREIGN KEY ("cancel_approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_pending_ops_check" CHECK ("devices"."pending_ops" IS NULL OR "devices"."pending_ops" >= 0);--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_credit_note_approval_check" CHECK (("invoices"."type" = 'credit_note') = ("invoices"."approved_by" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cancel_approval_check" CHECK (("orders"."cancel_approved_by" IS NULL OR "orders"."status" = 'cancelled') AND ("orders"."status" <> 'cancelled' OR "orders"."sent_at" IS NULL OR "orders"."cancel_approved_by" IS NOT NULL));