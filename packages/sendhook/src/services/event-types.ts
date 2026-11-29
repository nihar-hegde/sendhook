import { newId, SendhookError } from "@sendhook/core";
import type {
  CreateEventTypeBody,
  EventType,
  EventTypeList,
  PaginationQuery,
  UpdateEventTypeBody,
} from "@sendhook/contracts";
import { forProject, type Database, type EventTypeRow } from "@sendhook/db";
import type { Caller } from "../caller.ts";

// Event types are addressed by name. In M1 the catalog is descriptive: endpoints may
// subscribe to names that aren't in it (spec §6).

export interface EventTypeService {
  /** Alphabetical by name, archived ones included. */
  list(caller: Caller, page: PaginationQuery): Promise<EventTypeList>;
  /** A name the project already has is `event_type_exists`. */
  create(caller: Caller, body: CreateEventTypeBody): Promise<EventType>;
  update(
    caller: Caller,
    name: string,
    body: UpdateEventTypeBody,
  ): Promise<EventType>;
}

export function createEventTypeService(db: Database): EventTypeService {
  return {
    async list(caller, page) {
      const result = await forProject(db, caller.projectId).eventTypes.list(
        page,
      );
      return {
        data: result.items.map(toEventType),
        nextCursor: result.nextCursor,
      };
    },

    async create(caller, body) {
      const row = await forProject(db, caller.projectId).eventTypes.create({
        id: newId("evt"),
        name: body.name,
        description: body.description ?? null,
        examplePayload: body.examplePayload ?? null,
      });
      if (row === undefined) {
        throw new SendhookError(
          "event_type_exists",
          "An event type with this name already exists.",
        );
      }
      return toEventType(row);
    },

    async update(caller, name, body) {
      const row = await forProject(db, caller.projectId).eventTypes.update(
        name,
        {
          description: body.description,
          examplePayload: body.examplePayload,
          archived: body.archived,
        },
      );
      if (row === undefined) {
        throw new SendhookError(
          "event_type_not_found",
          "Event type not found.",
        );
      }
      return toEventType(row);
    },
  };
}

function toEventType(row: EventTypeRow): EventType {
  return {
    name: row.name,
    description: row.description,
    examplePayload: row.examplePayload,
    archived: row.archivedAt !== null,
    createdAt: row.createdAt,
  };
}
