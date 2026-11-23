CREATE TABLE "ai_insights" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"scope_key" text NOT NULL,
	"business_date" date NOT NULL,
	"status" text NOT NULL,
	"title_ar" text,
	"body_ar" text,
	"title_en" text,
	"body_en" text,
	"facts" jsonb NOT NULL,
	"highlights" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model_ref_id" uuid,
	"prompt_version" integer NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"error_kind" text,
	"retry_after" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ai_insights_status_check" CHECK ("ai_insights"."status" IN ('generating', 'ready', 'failed')),
	CONSTRAINT "ai_insights_scope_check" CHECK (("ai_insights"."scope_key" = 'all') = ("ai_insights"."branch_id" IS NULL) AND ("ai_insights"."branch_id" IS NULL OR "ai_insights"."scope_key" = "ai_insights"."branch_id"::text)),
	CONSTRAINT "ai_insights_ready_check" CHECK ("ai_insights"."status" <> 'ready' OR num_nonnulls("ai_insights"."title_ar", "ai_insights"."body_ar", "ai_insights"."title_en", "ai_insights"."body_en") = 4)
);
--> statement-breakpoint
CREATE TABLE "ai_models" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider_id" uuid NOT NULL,
	"model_id" text NOT NULL,
	"display_name" text NOT NULL,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"input_price_micros_per_m" bigint NOT NULL,
	"cached_input_price_micros_per_m" bigint NOT NULL,
	"output_price_micros_per_m" bigint NOT NULL,
	"max_output_tokens" integer DEFAULT 1200 NOT NULL,
	"reasoning_effort" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "ai_models_prices_check" CHECK ("ai_models"."input_price_micros_per_m" >= 0 AND "ai_models"."cached_input_price_micros_per_m" >= 0 AND "ai_models"."output_price_micros_per_m" >= 0),
	CONSTRAINT "ai_models_max_output_check" CHECK ("ai_models"."max_output_tokens" BETWEEN 64 AND 32000),
	CONSTRAINT "ai_models_reasoning_effort_check" CHECK ("ai_models"."reasoning_effort" IS NULL OR "ai_models"."reasoning_effort" IN ('minimal', 'low', 'medium', 'high'))
);
--> statement-breakpoint
CREATE TABLE "ai_platform_settings" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"default_model_id" uuid,
	"default_monthly_cap_micros" bigint DEFAULT 5000000 NOT NULL,
	"default_insight_enabled" boolean DEFAULT true NOT NULL,
	"new_tenants_enabled" boolean DEFAULT false NOT NULL,
	"warn_threshold_bp" integer DEFAULT 8000 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "ai_platform_settings_singleton_check" CHECK ("ai_platform_settings"."id" = 1),
	CONSTRAINT "ai_platform_settings_cap_check" CHECK ("ai_platform_settings"."default_monthly_cap_micros" >= 0),
	CONSTRAINT "ai_platform_settings_warn_check" CHECK ("ai_platform_settings"."warn_threshold_bp" BETWEEN 1 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "ai_providers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"adapter" text NOT NULL,
	"base_url" text,
	"is_enabled" boolean DEFAULT true NOT NULL,
	"key_ciphertext" text,
	"key_iv" text,
	"key_auth_tag" text,
	"key_master_id" text,
	"key_last4" text,
	"key_fingerprint" text,
	"key_set_at" timestamp with time zone,
	"key_set_by" uuid,
	"last_success_at" timestamp with time zone,
	"last_error_at" timestamp with time zone,
	"last_error_kind" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "ai_providers_adapter_check" CHECK ("ai_providers"."adapter" IN ('openai', 'fake')),
	CONSTRAINT "ai_providers_key_columns_check" CHECK (num_nonnulls("ai_providers"."key_ciphertext", "ai_providers"."key_iv", "ai_providers"."key_auth_tag", "ai_providers"."key_master_id", "ai_providers"."key_last4", "ai_providers"."key_fingerprint", "ai_providers"."key_set_at") IN (0, 7)),
	CONSTRAINT "ai_providers_last_error_kind_check" CHECK ("ai_providers"."last_error_kind" IS NULL OR "ai_providers"."last_error_kind" IN ('auth', 'permission', 'rate_limited', 'quota_exhausted', 'unavailable', 'timeout', 'content_filtered', 'refusal', 'context_too_long', 'bad_request', 'model_not_found', 'not_configured', 'cancelled', 'unknown'))
);
--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"branch_id" uuid,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"request_id" uuid NOT NULL,
	"step" smallint NOT NULL,
	"provider_id" uuid NOT NULL,
	"model_ref_id" uuid NOT NULL,
	"model_name" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"cached_input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"reasoning_tokens" integer NOT NULL,
	"input_price_micros_per_m" bigint NOT NULL,
	"cached_input_price_micros_per_m" bigint NOT NULL,
	"output_price_micros_per_m" bigint NOT NULL,
	"cost_micros" bigint NOT NULL,
	"period_month" text NOT NULL,
	"outcome" text NOT NULL,
	"error_kind" text,
	"latency_ms" integer NOT NULL,
	"provider_request_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_usage_kind_check" CHECK ("ai_usage"."kind" IN ('ask', 'insight')),
	CONSTRAINT "ai_usage_outcome_check" CHECK ("ai_usage"."outcome" IN ('ok', 'error', 'cancelled')),
	CONSTRAINT "ai_usage_error_kind_check" CHECK (("ai_usage"."outcome" = 'ok') = ("ai_usage"."error_kind" IS NULL) AND ("ai_usage"."error_kind" IS NULL OR "ai_usage"."error_kind" IN ('auth', 'permission', 'rate_limited', 'quota_exhausted', 'unavailable', 'timeout', 'content_filtered', 'refusal', 'context_too_long', 'bad_request', 'model_not_found', 'not_configured', 'cancelled', 'unknown'))),
	CONSTRAINT "ai_usage_tokens_check" CHECK ("ai_usage"."input_tokens" >= 0 AND "ai_usage"."cached_input_tokens" BETWEEN 0 AND "ai_usage"."input_tokens" AND "ai_usage"."output_tokens" >= 0 AND "ai_usage"."reasoning_tokens" BETWEEN 0 AND "ai_usage"."output_tokens" AND "ai_usage"."step" >= 1 AND "ai_usage"."latency_ms" >= 0),
	CONSTRAINT "ai_usage_money_check" CHECK ("ai_usage"."cost_micros" >= 0 AND "ai_usage"."input_price_micros_per_m" >= 0 AND "ai_usage"."cached_input_price_micros_per_m" >= 0 AND "ai_usage"."output_price_micros_per_m" >= 0),
	CONSTRAINT "ai_usage_period_month_check" CHECK ("ai_usage"."period_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "tenant_ai_config" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"enabled" boolean NOT NULL,
	"model_id" uuid,
	"monthly_cap_micros" bigint,
	"insight_enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "tenant_ai_config_cap_check" CHECK ("tenant_ai_config"."monthly_cap_micros" IS NULL OR "tenant_ai_config"."monthly_cap_micros" >= 0)
);
--> statement-breakpoint
ALTER TABLE "platform_audit_log" DROP CONSTRAINT "platform_audit_log_action_check";--> statement-breakpoint
ALTER TABLE "platform_audit_log" DROP CONSTRAINT "platform_audit_log_target_type_check";--> statement-breakpoint
ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_insights" ADD CONSTRAINT "ai_insights_model_ref_id_ai_models_id_fk" FOREIGN KEY ("model_ref_id") REFERENCES "public"."ai_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_models" ADD CONSTRAINT "ai_models_provider_id_ai_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."ai_providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD CONSTRAINT "ai_platform_settings_default_model_id_ai_models_id_fk" FOREIGN KEY ("default_model_id") REFERENCES "public"."ai_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_platform_settings" ADD CONSTRAINT "ai_platform_settings_updated_by_platform_admins_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_providers" ADD CONSTRAINT "ai_providers_key_set_by_platform_admins_id_fk" FOREIGN KEY ("key_set_by") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_provider_id_ai_providers_id_fk" FOREIGN KEY ("provider_id") REFERENCES "public"."ai_providers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_model_ref_id_ai_models_id_fk" FOREIGN KEY ("model_ref_id") REFERENCES "public"."ai_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_ai_config" ADD CONSTRAINT "tenant_ai_config_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_ai_config" ADD CONSTRAINT "tenant_ai_config_model_id_ai_models_id_fk" FOREIGN KEY ("model_id") REFERENCES "public"."ai_models"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_ai_config" ADD CONSTRAINT "tenant_ai_config_updated_by_platform_admins_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."platform_admins"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ai_insights_scope_day_uq" ON "ai_insights" USING btree ("tenant_id","scope_key","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_models_provider_model_uq" ON "ai_models" USING btree ("provider_id","model_id") WHERE "ai_models"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ai_models_provider_idx" ON "ai_models" USING btree ("provider_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_providers_slug_uq" ON "ai_providers" USING btree ("slug") WHERE "ai_providers"."deleted_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ai_usage_tenant_month_idx" ON "ai_usage" USING btree ("tenant_id","period_month");--> statement-breakpoint
CREATE INDEX "ai_usage_month_model_idx" ON "ai_usage" USING btree ("period_month","model_ref_id");--> statement-breakpoint
CREATE INDEX "ai_usage_request_idx" ON "ai_usage" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_ai_config_tenant_uq" ON "tenant_ai_config" USING btree ("tenant_id");--> statement-breakpoint
ALTER TABLE "platform_audit_log" ADD CONSTRAINT "platform_audit_log_action_check" CHECK ("platform_audit_log"."action" IN ('admin.bootstrap', 'admin.cli_password_reset', 'admin.login', 'admin.login_failed', 'admin.logout', 'admin.password_change', 'tenant.list', 'tenant.view', 'tenant.usage_view', 'tenant.create', 'tenant.update', 'tenant.logo_upload', 'tenant.suspend', 'tenant.reactivate', 'tenant.owner_password_reset', 'audit.list', 'ai.config_view', 'ai.settings_update', 'ai.provider_create', 'ai.provider_update', 'ai.provider_delete', 'ai.provider_key_set', 'ai.provider_key_clear', 'ai.provider_verify', 'ai.model_create', 'ai.model_update', 'ai.model_delete', 'ai.usage_view', 'ai.master_key_rotate', 'tenant.ai_view', 'tenant.ai_update'));--> statement-breakpoint
ALTER TABLE "platform_audit_log" ADD CONSTRAINT "platform_audit_log_target_type_check" CHECK ("platform_audit_log"."target_type" IS NULL OR "platform_audit_log"."target_type" IN ('tenant', 'user', 'platform_admin', 'ai_provider', 'ai_model', 'ai_settings'));