import type { ProjectId } from "@sendhook/core";
import { sql } from "drizzle-orm";
import { check, jsonb, text } from "drizzle-orm/pg-core";
import { createdAt } from "./columns.ts";
import { sendhook } from "./sendhook-schema.ts";

/** How the customer portal looks for this project (spec §9). */
export interface PortalBranding {
  readonly name?: string;
  readonly logoUrl?: string;
  readonly primaryColor?: string;
  readonly theme?: "light" | "dark" | "auto";
}

/** One per environment of the operator (prod, staging, …). */
export const projects = sendhook.table(
  "projects",
  {
    id: text().$type<ProjectId>().primaryKey(),
    /** Stable, human-readable handle, e.g. `default`. Library mode binds to a project by slug. */
    slug: text().notNull().unique("projects_slug_unique"),
    name: text().notNull(),
    portalBranding: jsonb().$type<PortalBranding>().notNull().default({}),
    portalAllowedOrigins: text().array().notNull().default([]),
    createdAt: createdAt(),
  },
  (table) => [
    check(
      "projects_slug_check",
      sql`${table.slug} ~ '^[a-z0-9][a-z0-9-]{0,62}$'`,
    ),
  ],
);
