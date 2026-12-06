import {
  portalScopes,
  sessionKinds,
  type ProjectId,
  type SessionId,
  type TenantId,
} from "@sendhook/core";
import { sql } from "drizzle-orm";
import { check, foreignKey, index, text, timestamp } from "drizzle-orm/pg-core";
import { createdAt, optionalTimestamp, sqlValueList } from "./columns.ts";
import { sendhook } from "./sendhook-schema.ts";
import { tenants } from "./tenants.ts";

/**
 * Admin and portal sessions: opaque random tokens, stored as SHA-256 hashes, short-lived
 * and revocable (ADR 0006). Admin rows have no project, tenant or scope. Portal rows have
 * all three.
 */
export const sessions = sendhook.table(
  "sessions",
  {
    id: text().$type<SessionId>().primaryKey(),
    kind: text({ enum: sessionKinds }).notNull(),
    projectId: text().$type<ProjectId>(),
    tenantId: text().$type<TenantId>(),
    scope: text({ enum: portalScopes }),
    tokenHash: text().notNull().unique("sessions_token_hash_unique"),
    expiresAt: timestamp({ withTimezone: true, mode: "date" }).notNull(),
    createdAt: createdAt(),
    revokedAt: optionalTimestamp(),
  },
  (table) => [
    // Checked only when both columns are set (portal rows), so admin rows pass.
    foreignKey({
      name: "sessions_tenant_fk",
      columns: [table.projectId, table.tenantId],
      foreignColumns: [tenants.projectId, tenants.id],
    }).onDelete("cascade"),
    index("sessions_tenant_idx").on(table.tenantId),
    check(
      "sessions_kind_check",
      sql`${table.kind} in ${sqlValueList(sessionKinds)}`,
    ),
    check(
      "sessions_scope_check",
      sql`${table.scope} is null or ${table.scope} in ${sqlValueList(portalScopes)}`,
    ),
    check(
      "sessions_shape_check",
      sql`(${table.kind} = 'admin' and ${table.projectId} is null and ${table.tenantId} is null and ${table.scope} is null)
        or (${table.kind} = 'portal' and ${table.projectId} is not null and ${table.tenantId} is not null and ${table.scope} is not null)`,
    ),
  ],
);
