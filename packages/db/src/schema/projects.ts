import { projectSlugPattern, type ProjectId } from "@sendhook/core";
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
      // One source for the rule: the pattern the CLI checks is the one Postgres enforces.
      // `sql.raw` is safe here: the pattern is a compile-time constant without a quote.
      sql`${table.slug} ~ ${sql.raw(`'${projectSlugPattern.source}'`)}`,
    ),
  ],
);
