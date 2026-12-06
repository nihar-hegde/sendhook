import {
  deliveryStatuses,
  type DeliveryId,
  type EndpointId,
  type MessageId,
  type ProjectId,
  type TenantId,
} from "@sendhook/core";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  createdAt,
  optionalTimestamp,
  sqlValueList,
  updatedAt,
} from "./columns.ts";
import { endpoints } from "./endpoints.ts";
import { messages } from "./messages.ts";
import { sendhook } from "./sendhook-schema.ts";
import { tenants } from "./tenants.ts";

/**
 * One per message × matching endpoint. In Postgres mode this table is also the queue
 * (spec §8): workers claim due rows with `FOR UPDATE SKIP LOCKED` and hold a lease
 * (`locked_until`, `locked_by`) whose `lock_token` fences out stale workers.
 */
export const deliveries = sendhook.table(
  "deliveries",
  {
    id: text().$type<DeliveryId>().primaryKey(),
    projectId: text().$type<ProjectId>().notNull(),
    messageId: text().$type<MessageId>().notNull(),
    endpointId: text().$type<EndpointId>().notNull(),
    tenantId: text().$type<TenantId>().notNull(),
    status: text({ enum: deliveryStatuses }).notNull().default("pending"),
    attemptCount: integer().notNull().default(0),
    nextAttemptAt: timestamp({ withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    lockedUntil: optionalTimestamp(),
    lockedBy: text(),
    lockToken: uuid(),
    lastAttemptAt: optionalTimestamp(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // The message and endpoint keys include tenant_id, so the database refuses a delivery
    // that pairs one tenant's message with another tenant's endpoint (guarantee 3). The
    // tenant key pins project_id, so project-wide lists can be indexed later (ADR 0016).
    foreignKey({
      name: "deliveries_tenant_fk",
      columns: [table.projectId, table.tenantId],
      foreignColumns: [tenants.projectId, tenants.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "deliveries_message_fk",
      columns: [table.tenantId, table.messageId],
      foreignColumns: [messages.tenantId, messages.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "deliveries_endpoint_fk",
      columns: [table.tenantId, table.endpointId],
      foreignColumns: [endpoints.tenantId, endpoints.id],
    }).onDelete("cascade"),
    unique("deliveries_message_endpoint_unique").on(
      table.messageId,
      table.endpointId,
    ),
    // The queue scan: only pending rows, ordered by when they're due.
    index("deliveries_due_idx")
      .on(table.nextAttemptAt)
      .where(sql`${table.status} = 'pending'`),
    index("deliveries_endpoint_status_idx").on(table.endpointId, table.status),
    index("deliveries_tenant_idx").on(table.tenantId, table.id),
    check(
      "deliveries_status_check",
      sql`${table.status} in ${sqlValueList(deliveryStatuses)}`,
    ),
    check("deliveries_attempt_count_check", sql`${table.attemptCount} >= 0`),
  ],
);
