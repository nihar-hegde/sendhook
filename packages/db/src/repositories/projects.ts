import type { ProjectId } from "@sendhook/core";
import { sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import { onlyRow } from "../results.ts";
import { projects } from "../schema/index.ts";

export type ProjectRow = typeof projects.$inferSelect;

export interface NewProject {
  readonly id: ProjectId;
  /** Must match the `projects_slug_check` pattern; callers validate it first. */
  readonly slug: string;
  readonly name: string;
}

/**
 * Returns the project with this slug, creating it from `values` if there isn't one. An
 * existing project is returned unchanged, name included.
 *
 * Unscoped by necessity, one of the two documented exceptions (with the API key lookup):
 * a project is what every other scope hangs from.
 *
 * `DO UPDATE SET slug = excluded.slug` changes nothing, but unlike `DO NOTHING` it makes
 * RETURNING give back the existing row, so one statement covers both cases without a
 * race. The row is new exactly when it carries the ID we generated.
 */
export async function ensureProject(
  db: Database,
  values: NewProject,
): Promise<{ row: ProjectRow; created: boolean }> {
  const row = onlyRow(
    await db
      .insert(projects)
      .values({ id: values.id, slug: values.slug, name: values.name })
      .onConflictDoUpdate({
        target: projects.slug,
        set: { slug: sql`excluded.slug` },
      })
      .returning(),
    "The project upsert",
  );
  return { row, created: row.id === values.id };
}
