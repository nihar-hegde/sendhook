import type { EventTypeId, JsonValue, ProjectId } from "@sendhook/core";
import { jsonb, text, unique } from "drizzle-orm/pg-core";
import { createdAt, optionalTimestamp } from "./columns.ts";
import { projects } from "./projects.ts";
import { sendhook } from "./sendhook-schema.ts";

/** The event catalog shown in the portal, e.g. `invoice.paid` with an example payload. */
export const eventTypes = sendhook.table(
  "event_types",
  {
    id: text().$type<EventTypeId>().primaryKey(),
    projectId: text()
      .$type<ProjectId>()
      .notNull()
      .references(() => projects.id, { onDelete: "cascade" }),
    name: text().notNull(),
    description: text(),
    examplePayload: jsonb().$type<JsonValue>(),
    createdAt: createdAt(),
    archivedAt: optionalTimestamp(),
  },
  (table) => [
    unique("event_types_project_name_unique").on(table.projectId, table.name),
  ],
);
