import type { ProjectId, TenantId } from "@sendhook/core";
import { jsonb, text, unique } from "drizzle-orm/pg-core";
import { createdAt, updatedAt } from "./columns.ts";
import { projects } from "./projects.ts";
import { sendhook } from "./sendhook-schema.ts";

/** The operator's customers, addressed in the API by the operator's own `externalId`. */
export const tenants = sendhook.table(
  "tenants",
  {
    id: text().$type<TenantId>().primaryKey(),
    projectId: text()
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    externalId: text().notNull(),
    name: text(),
    metadata: jsonb()
      .$type<Readonly<Record<string, string>>>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("tenants_project_external_id_unique").on(
      table.projectId,
      table.externalId,
    ),
    // Target of the composite foreign keys on endpoints, messages and sessions. Those
    // keys make the database itself refuse a row whose project doesn't match its
    // tenant's project (tenant isolation, guarantee 3).
    unique("tenants_project_id_unique").on(table.projectId, table.id),
  ],
);
