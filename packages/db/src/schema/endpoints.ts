import {
  endpointStatuses,
  type EndpointId,
  type ProjectId,
  type TenantId,
} from "@sendhook/core";
import { sql } from "drizzle-orm";
import { check, foreignKey, integer, text, unique } from "drizzle-orm/pg-core";
import {
  createdAt,
  optionalTimestamp,
  sqlValueList,
  updatedAt,
} from "./columns.ts";
import { sendhook } from "./sendhook-schema.ts";
import { tenants } from "./tenants.ts";

/** A tenant's webhook URL, its event-type filter and its encrypted signing secret. */
export const endpoints = sendhook.table(
  "endpoints",
  {
    id: text().$type<EndpointId>().primaryKey(),
    projectId: text().$type<ProjectId>().notNull(),
    tenantId: text().$type<TenantId>().notNull(),
    url: text().notNull(),
    description: text(),
    /** Event types this endpoint receives. Empty means all of them. */
    eventTypes: text().array().notNull().default([]),
    /** `v1.<keyId>.<payload>` from `SecretBox` (spec §4). Never returned or logged. */
    secretEncrypted: text().notNull(),
    status: text({ enum: endpointStatuses }).notNull().default("active"),
    rateLimitPerSec: integer(),
    disabledReason: text(),
    circuitOpenUntil: optionalTimestamp(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({
      name: "endpoints_tenant_fk",
      columns: [table.projectId, table.tenantId],
      foreignColumns: [tenants.projectId, tenants.id],
    }).onDelete("cascade"),
    // Target of the deliveries foreign key: a delivery's endpoint must belong to the
    // delivery's tenant.
    unique("endpoints_tenant_id_unique").on(table.tenantId, table.id),
    check(
      "endpoints_status_check",
      sql`${table.status} in ${sqlValueList(endpointStatuses)}`,
    ),
    check(
      "endpoints_rate_limit_check",
      sql`${table.rateLimitPerSec} is null or ${table.rateLimitPerSec} > 0`,
    ),
  ],
);
