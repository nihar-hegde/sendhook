CREATE SCHEMA IF NOT EXISTS "sendhook";
--> statement-breakpoint
CREATE TABLE "sendhook"."api_keys" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"key_hash" text NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "api_keys_key_hash_unique" UNIQUE("key_hash")
);
--> statement-breakpoint
CREATE TABLE "sendhook"."attempts" (
	"id" text PRIMARY KEY NOT NULL,
	"delivery_id" text NOT NULL,
	"attempt_no" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"duration_ms" integer NOT NULL,
	"request_headers" jsonb NOT NULL,
	"response_status" integer,
	"response_headers" jsonb,
	"response_body" text,
	"error_code" text,
	"error_message" text,
	CONSTRAINT "attempts_delivery_attempt_unique" UNIQUE("delivery_id","attempt_no"),
	CONSTRAINT "attempts_attempt_no_check" CHECK ("sendhook"."attempts"."attempt_no" >= 1),
	CONSTRAINT "attempts_duration_check" CHECK ("sendhook"."attempts"."duration_ms" >= 0),
	CONSTRAINT "attempts_response_body_check" CHECK (octet_length("sendhook"."attempts"."response_body") <= 4096)
);
--> statement-breakpoint
CREATE TABLE "sendhook"."deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"endpoint_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempt_count" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_until" timestamp with time zone,
	"locked_by" text,
	"lock_token" uuid,
	"last_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deliveries_message_endpoint_unique" UNIQUE("message_id","endpoint_id"),
	CONSTRAINT "deliveries_status_check" CHECK ("sendhook"."deliveries"."status" in ('pending', 'succeeded', 'failed', 'dead')),
	CONSTRAINT "deliveries_attempt_count_check" CHECK ("sendhook"."deliveries"."attempt_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sendhook"."endpoints" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"event_types" text[] DEFAULT '{}' NOT NULL,
	"secret_encrypted" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"rate_limit_per_sec" integer,
	"disabled_reason" text,
	"circuit_open_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "endpoints_tenant_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "endpoints_status_check" CHECK ("sendhook"."endpoints"."status" in ('active', 'paused', 'disabled')),
	CONSTRAINT "endpoints_rate_limit_check" CHECK ("sendhook"."endpoints"."rate_limit_per_sec" is null or "sendhook"."endpoints"."rate_limit_per_sec" > 0)
);
--> statement-breakpoint
CREATE TABLE "sendhook"."event_types" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"example_payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"archived_at" timestamp with time zone,
	CONSTRAINT "event_types_project_name_unique" UNIQUE("project_id","name")
);
--> statement-breakpoint
CREATE TABLE "sendhook"."messages" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"tenant_id" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"idempotency_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_tenant_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
CREATE TABLE "sendhook"."projects" (
	"id" text PRIMARY KEY NOT NULL,
	"slug" text NOT NULL,
	"name" text NOT NULL,
	"portal_branding" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"portal_allowed_origins" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "projects_slug_unique" UNIQUE("slug"),
	CONSTRAINT "projects_slug_check" CHECK ("sendhook"."projects"."slug" ~ '^[a-z0-9][a-z0-9-]{0,62}$')
);
--> statement-breakpoint
CREATE TABLE "sendhook"."sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"project_id" text,
	"tenant_id" text,
	"scope" text,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "sessions_kind_check" CHECK ("sendhook"."sessions"."kind" in ('admin', 'portal')),
	CONSTRAINT "sessions_scope_check" CHECK ("sendhook"."sessions"."scope" is null or "sendhook"."sessions"."scope" in ('read', 'read-write')),
	CONSTRAINT "sessions_shape_check" CHECK (("sendhook"."sessions"."kind" = 'admin' and "sendhook"."sessions"."project_id" is null and "sendhook"."sessions"."tenant_id" is null and "sendhook"."sessions"."scope" is null)
        or ("sendhook"."sessions"."kind" = 'portal' and "sendhook"."sessions"."project_id" is not null and "sendhook"."sessions"."tenant_id" is not null and "sendhook"."sessions"."scope" is not null))
);
--> statement-breakpoint
CREATE TABLE "sendhook"."tenants" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"external_id" text NOT NULL,
	"name" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_project_external_id_unique" UNIQUE("project_id","external_id"),
	CONSTRAINT "tenants_project_id_unique" UNIQUE("project_id","id")
);
--> statement-breakpoint
ALTER TABLE "sendhook"."api_keys" ADD CONSTRAINT "api_keys_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "sendhook"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."attempts" ADD CONSTRAINT "attempts_delivery_id_deliveries_id_fk" FOREIGN KEY ("delivery_id") REFERENCES "sendhook"."deliveries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."deliveries" ADD CONSTRAINT "deliveries_message_fk" FOREIGN KEY ("tenant_id","message_id") REFERENCES "sendhook"."messages"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."deliveries" ADD CONSTRAINT "deliveries_endpoint_fk" FOREIGN KEY ("tenant_id","endpoint_id") REFERENCES "sendhook"."endpoints"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."endpoints" ADD CONSTRAINT "endpoints_tenant_fk" FOREIGN KEY ("project_id","tenant_id") REFERENCES "sendhook"."tenants"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."event_types" ADD CONSTRAINT "event_types_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "sendhook"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."messages" ADD CONSTRAINT "messages_tenant_fk" FOREIGN KEY ("project_id","tenant_id") REFERENCES "sendhook"."tenants"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."sessions" ADD CONSTRAINT "sessions_tenant_fk" FOREIGN KEY ("project_id","tenant_id") REFERENCES "sendhook"."tenants"("project_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sendhook"."tenants" ADD CONSTRAINT "tenants_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "sendhook"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_keys_project_idx" ON "sendhook"."api_keys" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "deliveries_due_idx" ON "sendhook"."deliveries" USING btree ("next_attempt_at") WHERE "sendhook"."deliveries"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "deliveries_endpoint_status_idx" ON "sendhook"."deliveries" USING btree ("endpoint_id","status");--> statement-breakpoint
CREATE INDEX "deliveries_tenant_idx" ON "sendhook"."deliveries" USING btree ("tenant_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_idempotency_key_unique" ON "sendhook"."messages" USING btree ("project_id","idempotency_key") WHERE "sendhook"."messages"."idempotency_key" is not null;--> statement-breakpoint
CREATE INDEX "sessions_tenant_idx" ON "sendhook"."sessions" USING btree ("tenant_id");