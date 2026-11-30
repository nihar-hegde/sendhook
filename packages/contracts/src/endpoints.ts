import {
  endpointStatuses,
  maxEndpointUrlLength,
  type EndpointStatus,
} from "@sendhook/core";
import { z } from "zod";
import { idParam, isoDateTime, listOf, storableString } from "./common.ts";
import { eventTypeName } from "./event-types.ts";

/**
 * The URL's shape only. Whether it may point at a private address depends on
 * `SENDHOOK_ALLOW_PRIVATE_URLS`, which a static schema can't know, so the service
 * applies the full rule (`checkEndpointUrl` in @sendhook/core) on every create and
 * update, including calls that don't come through HTTP.
 */
const endpointUrl = z
  .url({ protocol: /^https?$/ })
  .max(maxEndpointUrlLength)
  // The URL parser accepts a NUL and percent-encodes it, but the raw string is stored.
  .refine((value) => !value.includes("\u0000"), {
    message: "Must not contain the NUL character (U+0000).",
  })
  .meta({ example: "https://example.com/webhooks" });

const description = storableString.min(1).max(500);

const maxEventTypes = 100;

const eventTypeFilter = z
  .array(eventTypeName)
  .max(maxEventTypes)
  .refine((names) => new Set(names).size === names.length, {
    message: "Event types must not repeat.",
  })
  .meta({
    description: "The event types to receive. Empty means all of them.",
  });

/**
 * Operators can pause and resume an endpoint. `disabled` is set by Sendhook only (a 410
 * response or auto-disable); setting `active` re-enables it.
 */
const settableEndpointStatuses = [
  "active",
  "paused",
] as const satisfies readonly EndpointStatus[];

export const endpointSchema = z
  .object({
    id: z.string(),
    tenantId: z.string().meta({ description: "Your ID for the tenant." }),
    url: z.string(),
    description: z.string().nullable(),
    eventTypes: z.array(z.string()),
    status: z.enum(endpointStatuses),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
  })
  .meta({ id: "Endpoint" });
export type Endpoint = z.output<typeof endpointSchema>;

/** The create response: the endpoint plus its signing secret, shown this once. */
export const createdEndpointSchema = endpointSchema
  .extend({
    secret: z.string().meta({
      description:
        "The signing secret (`whsec_…`). Store it now; get it again with reveal-secret.",
    }),
  })
  .meta({ id: "CreatedEndpoint" });
export type CreatedEndpoint = z.output<typeof createdEndpointSchema>;

export const endpointListSchema = listOf(endpointSchema).meta({
  id: "EndpointList",
});
export type EndpointList = z.output<typeof endpointListSchema>;

export const endpointSecretSchema = z
  .object({ secret: z.string() })
  .meta({ id: "EndpointSecret" });
export type EndpointSecret = z.output<typeof endpointSecretSchema>;

export const endpointParamsSchema = z.strictObject({
  endpointId: idParam("ep", "An endpoint ID."),
});
export type EndpointParams = z.output<typeof endpointParamsSchema>;

export const createEndpointBodySchema = z.strictObject({
  url: endpointUrl,
  description: description.optional(),
  eventTypes: eventTypeFilter.optional(),
});
export type CreateEndpointBody = z.output<typeof createEndpointBodySchema>;

export const updateEndpointBodySchema = z.strictObject({
  url: endpointUrl.optional(),
  description: description.nullable().optional(),
  eventTypes: eventTypeFilter.optional(),
  status: z.enum(settableEndpointStatuses).optional(),
});
export type UpdateEndpointBody = z.output<typeof updateEndpointBodySchema>;
