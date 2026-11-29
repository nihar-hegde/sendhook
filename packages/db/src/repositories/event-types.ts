import {
  isEventTypeName,
  type EventTypeId,
  type JsonValue,
  type ProjectId,
} from "@sendhook/core";
import { and, asc, eq, gt, sql, type SQL } from "drizzle-orm";
import type { Database } from "../client.ts";
import {
  decodeCursor,
  toPage,
  type Page,
  type PageRequest,
} from "../pagination.ts";
import { eventTypes } from "../schema/index.ts";

export type EventTypeRow = typeof eventTypes.$inferSelect;

export interface NewEventType {
  readonly id: EventTypeId;
  readonly name: string;
  readonly description: string | null;
  /** `null` means no example. */
  readonly examplePayload: JsonValue;
}

/** The fields a write may set. A field that's missing or `undefined` is left as it is. */
export interface EventTypeChanges {
  readonly description?: string | null | undefined;
  /** `null` clears the example. */
  readonly examplePayload?: JsonValue | undefined;
  readonly archived?: boolean | undefined;
}

export interface EventTypeRepository {
  /** `undefined` if the project already has an event type with this name. */
  create(values: NewEventType): Promise<EventTypeRow | undefined>;
  /**
   * Alphabetical by name. Unlike the other lists, the catalog isn't newest first: names
   * are what people scan for, and the unique (project_id, name) index serves this order.
   */
  list(page: PageRequest): Promise<Page<EventTypeRow>>;
  update(
    name: string,
    changes: EventTypeChanges,
  ): Promise<EventTypeRow | undefined>;
}

export function projectEventTypes(
  db: Database,
  projectId: ProjectId,
): EventTypeRepository {
  const byName = (name: string) =>
    and(eq(eventTypes.projectId, projectId), eq(eventTypes.name, name));

  return {
    async create(values) {
      // DO NOTHING plus an empty RETURNING means "the name is taken", with no error to
      // parse. The constraint, not a prior SELECT, decides, so concurrent creates can't
      // both succeed.
      const [row] = await db
        .insert(eventTypes)
        .values({
          id: values.id,
          projectId,
          name: values.name,
          description: values.description,
          examplePayload: values.examplePayload,
        })
        .onConflictDoNothing({
          target: [eventTypes.projectId, eventTypes.name],
        })
        .returning();
      return row;
    },

    async list(page) {
      const after =
        page.cursor === undefined
          ? undefined
          : decodeCursor(page.cursor, (value): value is string =>
              isEventTypeName(value),
            );
      const rows = await db
        .select()
        .from(eventTypes)
        .where(
          and(
            eq(eventTypes.projectId, projectId),
            after === undefined ? undefined : gt(eventTypes.name, after),
          ),
        )
        .orderBy(asc(eventTypes.name))
        .limit(page.limit + 1);
      return toPage(rows, page.limit, (row) => row.name);
    },

    async update(name, changes) {
      // Built field by field: an allow-list, so nothing else on `changes` reaches a column.
      const set: {
        description?: string | null;
        examplePayload?: JsonValue;
        archivedAt?: SQL | null;
      } = {};
      if (changes.description !== undefined) {
        set.description = changes.description;
      }
      if (changes.examplePayload !== undefined) {
        set.examplePayload = changes.examplePayload;
      }
      if (changes.archived !== undefined) {
        // Archiving again keeps the original time; un-archiving clears it.
        set.archivedAt = changes.archived
          ? sql`coalesce(${eventTypes.archivedAt}, now())`
          : null;
      }
      if (Object.keys(set).length === 0) {
        const [row] = await db
          .select()
          .from(eventTypes)
          .where(byName(name))
          .limit(1);
        return row;
      }
      const [row] = await db
        .update(eventTypes)
        .set(set)
        .where(byName(name))
        .returning();
      return row;
    },
  };
}
