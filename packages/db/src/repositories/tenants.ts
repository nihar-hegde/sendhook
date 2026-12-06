import { isId, type ProjectId, type TenantId } from "@sendhook/core";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  decodeCursor,
  toPage,
  type Page,
  type PageRequest,
} from "../pagination.ts";
import { onlyRow } from "../results.ts";
import { tenants } from "../schema/index.ts";

export type TenantRow = typeof tenants.$inferSelect;

/** The fields a write may set. A field that's missing or `undefined` is left as it is. */
export interface TenantChanges {
  readonly name?: string | null | undefined;
  readonly metadata?: Readonly<Record<string, string>> | undefined;
}

export interface TenantRepository {
  /**
   * Creates the tenant (with ID `id`), or updates the one that already has this external
   * ID. On create, missing fields start empty.
   */
  upsert(
    values: {
      readonly id: TenantId;
      readonly externalId: string;
    } & TenantChanges,
  ): Promise<{ row: TenantRow; created: boolean }>;
  findByExternalId(externalId: string): Promise<TenantRow | undefined>;
  /** Newest first. */
  list(page: PageRequest): Promise<Page<TenantRow>>;
  update(
    externalId: string,
    changes: TenantChanges,
  ): Promise<TenantRow | undefined>;
  /**
   * Deletes the tenant and, by cascade, everything under it. Returns the deleted tenant's
   * ID, or `undefined` when no tenant has this external ID.
   */
  delete(externalId: string): Promise<TenantId | undefined>;
}

/**
 * Copies only the settable fields that have a value. This is an allow-list: whatever
 * else the caller's object carries (a request body's `id`, say) can never reach a column.
 */
function settable(changes: TenantChanges): {
  name?: string | null;
  metadata?: Readonly<Record<string, string>>;
} {
  const set: {
    name?: string | null;
    metadata?: Readonly<Record<string, string>>;
  } = {};
  if (changes.name !== undefined) {
    set.name = changes.name;
  }
  if (changes.metadata !== undefined) {
    set.metadata = changes.metadata;
  }
  return set;
}

export function projectTenants(
  db: Database,
  projectId: ProjectId,
): TenantRepository {
  const byExternalId = (externalId: string) =>
    and(eq(tenants.projectId, projectId), eq(tenants.externalId, externalId));

  async function findByExternalId(externalId: string) {
    const [row] = await db
      .select()
      .from(tenants)
      .where(byExternalId(externalId))
      .limit(1);
    return row;
  }

  return {
    async upsert(values) {
      const set = settable(values);
      const row = onlyRow(
        await db
          .insert(tenants)
          .values({
            id: values.id,
            projectId,
            externalId: values.externalId,
            ...set,
          })
          .onConflictDoUpdate({
            target: [tenants.projectId, tenants.externalId],
            // `$onUpdate` only applies to UPDATE statements, so the upsert sets it itself.
            set: { ...set, updatedAt: sql`now()` },
          })
          .returning(),
        "The tenant upsert",
      );
      // On conflict, the existing row comes back with its own ID, not the one we made.
      return { row, created: row.id === values.id };
    },

    findByExternalId,

    async list(page) {
      const after =
        page.cursor === undefined
          ? undefined
          : decodeCursor(page.cursor, (value) => isId("ten", value));
      // Served by the unique (project_id, id) index. IDs are ULIDs, so id order is
      // creation order to the millisecond (see `newId`).
      const rows = await db
        .select()
        .from(tenants)
        .where(
          and(
            eq(tenants.projectId, projectId),
            after === undefined ? undefined : lt(tenants.id, after),
          ),
        )
        .orderBy(desc(tenants.id))
        .limit(page.limit + 1);
      return toPage(rows, page.limit, (row) => row.id);
    },

    async update(externalId, changes) {
      const set = settable(changes);
      if (Object.keys(set).length === 0) {
        // Nothing to change: answer with the current row, and leave updated_at alone.
        return findByExternalId(externalId);
      }
      const [row] = await db
        .update(tenants)
        .set(set)
        .where(byExternalId(externalId))
        .returning();
      return row;
    },

    async delete(externalId) {
      const deleted = await db
        .delete(tenants)
        .where(byExternalId(externalId))
        .returning({ id: tenants.id });
      return deleted[0]?.id;
    },
  };
}
