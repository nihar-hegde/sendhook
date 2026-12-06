-- messages.payload becomes text (ADR 0013). Payloads already stored as jsonb are kept as
-- their JSON text: Postgres writes each one out as the text it prints today.
--
-- deliveries gets project_id (ADR 0016). It is NOT NULL and needs no backfill, because
-- nothing has created delivery rows before this migration; the first code that inserts
-- them arrives in the same milestone.
ALTER TABLE "sendhook"."messages" ALTER COLUMN "payload" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "sendhook"."deliveries" ADD COLUMN "project_id" text NOT NULL;--> statement-breakpoint
ALTER TABLE "sendhook"."deliveries" ADD CONSTRAINT "deliveries_tenant_fk" FOREIGN KEY ("project_id","tenant_id") REFERENCES "sendhook"."tenants"("project_id","id") ON DELETE cascade ON UPDATE no action;