import { newId, type ProjectId } from "@sendhook/core";
import { ensureProject, type Database, type ProjectRow } from "@sendhook/db";

export interface Project {
  readonly id: ProjectId;
  readonly slug: string;
  readonly name: string;
  readonly createdAt: Date;
}

export interface ProjectService {
  /**
   * Returns the project with this slug, creating it if it's missing (`sendhook init`).
   * An existing project keeps its name. The slug must already be valid
   * (`^[a-z0-9][a-z0-9-]{0,62}$`); the caller checks it.
   */
  ensure(values: {
    readonly slug: string;
    readonly name: string;
  }): Promise<{ project: Project; created: boolean }>;
}

export function createProjectService(db: Database): ProjectService {
  return {
    async ensure(values) {
      const { row, created } = await ensureProject(db, {
        id: newId("prj"),
        slug: values.slug,
        name: values.name,
      });
      return { project: toProject(row), created };
    },
  };
}

function toProject(row: ProjectRow): Project {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    createdAt: row.createdAt,
  };
}
