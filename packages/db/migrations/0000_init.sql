CREATE TYPE "public"."asset_kind" AS ENUM('source_photo', 'generated_image', 'clip', 'final_video', 'thumbnail', 'qa_frame', 'logo');--> statement-breakpoint
CREATE TYPE "public"."audience" AS ENUM('men', 'women');--> statement-breakpoint
CREATE TYPE "public"."brand_status" AS ENUM('active', 'suspended');--> statement-breakpoint
CREATE TYPE "public"."job_status" AS ENUM('queued', 'running', 'needs_review', 'delivered', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."job_type" AS ENUM('photo', 'video');--> statement-breakpoint
CREATE TYPE "public"."ledger_reason" AS ENUM('purchase', 'hold', 'settle', 'refund', 'adjustment', 'pilot_grant');--> statement-breakpoint
CREATE TYPE "public"."payment_provider" AS ENUM('manual', 'flutterwave');--> statement-breakpoint
CREATE TYPE "public"."payment_status" AS ENUM('pending', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."platform" AS ENUM('facebook', 'instagram', 'tiktok', 'linkedin', 'youtube_shorts');--> statement-breakpoint
CREATE TYPE "public"."review_reason" AS ENUM('qa_failed', 'judge_unavailable', 'submit_unknown', 'content_policy');--> statement-breakpoint
CREATE TYPE "public"."step_kind" AS ENUM('analyze', 'image', 'image_qa', 'video_1', 'extend', 'merge', 'video_qa', 'captions', 'deliver');--> statement-breakpoint
CREATE TYPE "public"."step_status" AS ENUM('pending', 'submitting', 'waiting', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."suit_type" AS ENUM('wedding', 'corporate', 'casual_blazer', 'custom', 'mixed');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('owner', 'admin');--> statement-breakpoint
CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "asset" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"job_id" uuid,
	"job_step_id" uuid,
	"kind" "asset_kind" NOT NULL,
	"storage_key" text NOT NULL,
	"mime" text NOT NULL,
	"bytes" integer NOT NULL,
	"is_final" boolean DEFAULT false NOT NULL,
	"source_url" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "asset_storageKey_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_user_id" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "brand" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"logo_asset_id" uuid,
	"colours" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"locations" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"whatsapp" text,
	"default_audience" "audience" DEFAULT 'men' NOT NULL,
	"auto_deliver_flagged" boolean DEFAULT false NOT NULL,
	"daily_job_cap" integer DEFAULT 10 NOT NULL,
	"status" "brand_status" DEFAULT 'active' NOT NULL,
	"credit_balance" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "brand_credit_balance_non_negative" CHECK ("brand"."credit_balance" >= 0)
);
--> statement-breakpoint
CREATE TABLE "caption" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"platform" "platform" NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "credit_ledger_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"brand_id" uuid NOT NULL,
	"delta" integer NOT NULL,
	"reason" "ledger_reason" NOT NULL,
	"job_id" uuid,
	"payment_id" uuid,
	"actor_user_id" text,
	"balance_after" integer NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_ledger_balance_non_negative" CHECK ("credit_ledger"."balance_after" >= 0),
	CONSTRAINT "credit_ledger_delta_sign" CHECK (("credit_ledger"."reason" = 'hold' AND "credit_ledger"."delta" < 0)
       OR ("credit_ledger"."reason" = 'settle' AND "credit_ledger"."delta" = 0)
       OR ("credit_ledger"."reason" IN ('refund', 'purchase', 'pilot_grant') AND "credit_ledger"."delta" > 0)
       OR ("credit_ledger"."reason" = 'adjustment' AND "credit_ledger"."delta" <> 0)),
	CONSTRAINT "credit_ledger_job_link" CHECK ("credit_ledger"."reason" NOT IN ('hold', 'settle', 'refund') OR "credit_ledger"."job_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "job" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"created_by_user_id" text,
	"type" "job_type" NOT NULL,
	"direct_image" boolean DEFAULT false NOT NULL,
	"audience" "audience" NOT NULL,
	"suit_type" "suit_type" NOT NULL,
	"scene" text,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "job_status" DEFAULT 'queued' NOT NULL,
	"current_step" "step_kind",
	"suit_spec" jsonb,
	"prompt_versions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"credits_held" integer NOT NULL,
	"cost_usd_micros" bigint DEFAULT 0 NOT NULL,
	"needs_review" boolean DEFAULT false NOT NULL,
	"review_reason" "review_reason",
	"failure_reason" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "job_credits_held_positive" CHECK ("job"."credits_held" > 0)
);
--> statement-breakpoint
CREATE TABLE "job_step" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"kind" "step_kind" NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"status" "step_status" DEFAULT 'pending' NOT NULL,
	"provider" text,
	"provider_task_id" text,
	"callback_token" text,
	"poll_count" integer DEFAULT 0 NOT NULL,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"request_json" jsonb,
	"response_json" jsonb,
	"cost_usd_micros" bigint DEFAULT 0 NOT NULL,
	"error" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"brand_id" uuid NOT NULL,
	"provider" "payment_provider" NOT NULL,
	"provider_ref" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"currency" text DEFAULT 'ZMW' NOT NULL,
	"credits" integer NOT NULL,
	"status" "payment_status" DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_providerRef_unique" UNIQUE("provider_ref"),
	CONSTRAINT "payment_credits_positive" CHECK ("payment"."credits" > 0)
);
--> statement-breakpoint
CREATE TABLE "prompt_version" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"notes" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "qa_result" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_step_id" uuid NOT NULL,
	"candidate_asset_id" uuid NOT NULL,
	"verified" boolean NOT NULL,
	"aspects" jsonb,
	"score" integer,
	"pass" boolean NOT NULL,
	"mismatches" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"correction" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "qa_result_score_range" CHECK ("qa_result"."score" IS NULL OR ("qa_result"."score" BETWEEN 0 AND 100))
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by_user_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"role" "user_role" DEFAULT 'owner' NOT NULL,
	"brand_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email"),
	CONSTRAINT "user_owner_has_brand" CHECK ("user"."role" = 'admin' OR "user"."brand_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_job_step_id_job_step_id_fk" FOREIGN KEY ("job_step_id") REFERENCES "public"."job_step"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "caption" ADD CONSTRAINT "caption_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_payment_id_payment_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payment"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_ledger" ADD CONSTRAINT "credit_ledger_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job" ADD CONSTRAINT "job_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "job_step" ADD CONSTRAINT "job_step_job_id_job_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."job"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment" ADD CONSTRAINT "payment_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_result" ADD CONSTRAINT "qa_result_job_step_id_job_step_id_fk" FOREIGN KEY ("job_step_id") REFERENCES "public"."job_step"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qa_result" ADD CONSTRAINT "qa_result_candidate_asset_id_asset_id_fk" FOREIGN KEY ("candidate_asset_id") REFERENCES "public"."asset"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "setting" ADD CONSTRAINT "setting_updated_by_user_id_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user" ADD CONSTRAINT "user_brand_id_brand_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brand"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "asset_brand_idx" ON "asset" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "asset_job_idx" ON "asset" USING btree ("job_id");--> statement-breakpoint
CREATE INDEX "audit_log_target_idx" ON "audit_log" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "caption_job_platform_uq" ON "caption" USING btree ("job_id","platform");--> statement-breakpoint
CREATE INDEX "credit_ledger_brand_seq_idx" ON "credit_ledger" USING btree ("brand_id","seq");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_job_hold_uq" ON "credit_ledger" USING btree ("job_id") WHERE "credit_ledger"."reason" = 'hold';--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_job_settle_uq" ON "credit_ledger" USING btree ("job_id") WHERE "credit_ledger"."reason" = 'settle';--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_job_refund_uq" ON "credit_ledger" USING btree ("job_id") WHERE "credit_ledger"."reason" = 'refund';--> statement-breakpoint
CREATE UNIQUE INDEX "credit_ledger_payment_uq" ON "credit_ledger" USING btree ("payment_id") WHERE "credit_ledger"."reason" = 'purchase';--> statement-breakpoint
CREATE INDEX "job_brand_created_idx" ON "job" USING btree ("brand_id","created_at");--> statement-breakpoint
CREATE INDEX "job_status_idx" ON "job" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "job_step_attempt_uq" ON "job_step" USING btree ("job_id","kind","attempt");--> statement-breakpoint
CREATE UNIQUE INDEX "job_step_provider_task_uq" ON "job_step" USING btree ("provider","provider_task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "job_step_callback_token_uq" ON "job_step" USING btree ("callback_token");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_version_key_version_uq" ON "prompt_version" USING btree ("key","version");--> statement-breakpoint
CREATE UNIQUE INDEX "prompt_version_one_active_uq" ON "prompt_version" USING btree ("key") WHERE "prompt_version"."active";--> statement-breakpoint
CREATE INDEX "qa_result_step_idx" ON "qa_result" USING btree ("job_step_id");--> statement-breakpoint
CREATE INDEX "session_user_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "user_brand_idx" ON "user" USING btree ("brand_id");