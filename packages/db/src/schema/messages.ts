import type { MessageId, ProjectId, TenantId } from "@sendhook/core";
import { sql } from "drizzle-orm";
import { foreignKey, text, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { createdAt } from "./columns.ts";
import { sendhook } from "./sendhook-schema.ts";
import { tenants } from "./tenants.ts";

/** One row per accepted event. The payload is stored once, however many endpoints get it. */
export const messages = sendhook.table(
  "messages",
  {
    id: text().$type<MessageId>().primaryKey(),
    projectId: text().$type<ProjectId>().notNull(),
    tenantId: text().$type<TenantId>().notNull(),
    eventType: text().notNull(),
    /** The exact JSON text delivered as `data`, serialized once at ingest (ADR 0013). */
    payload: text().notNull(),
    idempotencyKey: text(),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      name: "messages_tenant_fk",
      columns: [table.projectId, table.tenantId],
      foreignColumns: [tenants.projectId, tenants.id],
    }).onDelete("cascade"),
    // Target of the deliveries foreign key. It also serves "a tenant's messages, newest
    // first": IDs are ULIDs, so id order is creation order to the millisecond.
    unique("messages_tenant_id_unique").on(table.tenantId, table.id),
    // Partial, so rows without a key take no space in the index.
    uniqueIndex("messages_idempotency_key_unique")
      .on(table.projectId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} is not null`),
  ],
);
