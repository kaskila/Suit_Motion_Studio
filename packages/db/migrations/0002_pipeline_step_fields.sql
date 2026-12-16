ALTER TYPE "public"."step_status" ADD VALUE 'running' BEFORE 'submitting';--> statement-breakpoint
ALTER TABLE "job_step" ADD COLUMN "last_polled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_step" ADD COLUMN "callback_received_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_step" ADD COLUMN "not_before" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "job_step" ADD COLUMN "output" jsonb;