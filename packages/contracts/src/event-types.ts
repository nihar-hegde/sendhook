import { eventTypeNamePattern, maxEventTypeNameLength } from "@sendhook/core";
import { z } from "zod";
import { isoDateTime, jsonValue, listOf, storableString } from "./common.ts";

// Event types are addressed by name (`/v1/event-types/invoice.paid`). In milestone 1 the
// catalog is descriptive: endpoints may subscribe to names that aren't in it.

export const eventTypeName = z
  .string()
  .max(maxEventTypeNameLength)
  .regex(
    eventTypeNamePattern,
    "Use lowercase dotted segments that start with a letter, like invoice.paid.",
  )
  .meta({ example: "invoice.paid" });

const description = storableString.min(1).max(500);

/** Any JSON value. `null` means "no example", so a PATCH can clear it. */
const examplePayload = jsonValue;

export const eventTypeSchema = z
  .object({
    name: z.string(),
    description: z.string().nullable(),
    examplePayload: examplePayload.meta({
      description: "`null` when there's no example.",
    }),
    archived: z
      .boolean()
      .meta({ description: "Hidden from the portal's catalog." }),
    createdAt: isoDateTime,
  })
  .meta({ id: "EventType" });
export type EventType = z.output<typeof eventTypeSchema>;

export const eventTypeListSchema = listOf(eventTypeSchema).meta({
  id: "EventTypeList",
});
export type EventTypeList = z.output<typeof eventTypeListSchema>;

export const eventTypeParamsSchema = z.strictObject({ name: eventTypeName });
export type EventTypeParams = z.output<typeof eventTypeParamsSchema>;

export const createEventTypeBodySchema = z.strictObject({
  name: eventTypeName,
  description: description.optional(),
  examplePayload: examplePayload.optional(),
});
export type CreateEventTypeBody = z.output<typeof createEventTypeBodySchema>;

export const updateEventTypeBodySchema = z.strictObject({
  description: description.nullable().optional(),
  examplePayload: examplePayload.optional(),
  archived: z.boolean().optional(),
});
export type UpdateEventTypeBody = z.output<typeof updateEventTypeBodySchema>;
