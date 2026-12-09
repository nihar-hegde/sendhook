import { deliveryStatuses } from "@sendhook/core";
import { z } from "zod";
import { idParam, isoDateTime } from "./common.ts";
import { eventTypeName } from "./event-types.ts";
import { tenantExternalId } from "./tenants.ts";

// An event is what the operator sends. Sendhook stores it as a message (`msg_…`), which
// is why the ID fields say `messageId`.

/**
 * Any JSON value, left as `unknown` and not walked. The body parser has already proved
 * the request is JSON, and the text that gets stored is made from the raw request body,
 * not from this parsed copy (ADR 0013), so walking it would cost time and check nothing.
 * Zod 4 still refuses a missing `payload` key; `null` is allowed.
 */
const eventPayload = z.unknown().meta({
  description: "The event's data. Any JSON value; it is delivered as it is.",
  example: { invoiceId: "inv_9" },
});

export const sendEventBodySchema = z.strictObject({
  tenantId: tenantExternalId,
  eventType: eventTypeName,
  payload: eventPayload,
});
export type SendEventBody = z.output<typeof sendEventBodySchema>;

export const sentEventSchema = z
  .object({ messageId: z.string() })
  .meta({ id: "SentEvent" });
export type SentEvent = z.output<typeof sentEventSchema>;

export const eventParamsSchema = z.strictObject({
  messageId: idParam("msg", "A message ID."),
});
export type EventParams = z.output<typeof eventParamsSchema>;

const eventDeliverySchema = z
  .object({
    id: z.string(),
    endpointId: z.string(),
    status: z.enum(deliveryStatuses),
    attemptCount: z.number().int(),
  })
  .meta({ id: "EventDelivery" });

// The payload is deliberately not here: no read returns one yet. The security rules list
// full payloads among the things the API doesn't hand out, and ADR 0013 leaves open how a
// read would show one.
export const eventSchema = z
  .object({
    id: z.string(),
    tenantId: z.string().meta({ description: "Your ID for the tenant." }),
    eventType: z.string(),
    createdAt: isoDateTime,
    deliveries: z.array(eventDeliverySchema).meta({
      description: "One per endpoint the event went to.",
    }),
  })
  .meta({ id: "Event" });
export type Event = z.output<typeof eventSchema>;
